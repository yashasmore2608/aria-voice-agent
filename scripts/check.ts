// npm run check: uses your real key to test each part of a call, using the app's own code.
// Aria's voice reads a line, the recogniser listens to it, and the text is compared.
import { config, MODELS } from '../server/config.ts';
import { TOOL_SCHEMAS } from '../server/agent/tools.ts';
import { detectLanguage } from '../server/call/language.ts';
import { streamChat } from '../server/providers/llm.ts';
import { PAUSE_MS, SpeechToText } from '../server/providers/stt.ts';
import { msOfAudio, speak } from '../server/providers/tts.ts';
import { VOICES } from '../server/settings.ts';
import type { Language } from '../shared/types.ts';

if (!config.sarvamKey) { console.error('SARVAM_API_KEY is empty. Put it in .env first.'); process.exit(1); }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LINES: [Language, string][] = [
  ['English', 'Where is my order? The order number is 103.'],
  ['Hindi', 'नमस्ते, मेरा सामान कब तक आएगा?'],
  ['Hinglish', 'मुझे अपना order cancel करना है, please help कीजिए।'],
];
let bad = 0;
const report = (ok: boolean, text: string) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); };

/** 24 kHz to 16 kHz: every 3 samples become 2. */
function to16k(pcm: Buffer) {
  const out = Buffer.alloc(Math.floor(pcm.length / 6) * 4);
  for (let i = 0, o = 0; o + 4 <= out.length; i += 6, o += 4) {
    const [a, b, c] = [pcm.readInt16LE(i), pcm.readInt16LE(i + 2), pcm.readInt16LE(i + 4)];
    out.writeInt16LE(a, o);
    out.writeInt16LE(Math.round((b + c) / 2), o + 2);
  }
  return out;
}

async function voice(text: string, language: Language, id: string, speed = 1) {
  const t = Date.now();
  let first = 0;
  const parts: Buffer[] = [];
  for await (const c of speak(text, { voice: id, speed, language })) { first ||= Date.now() - t; parts.push(c); }
  return { pcm: Buffer.concat(parts), first };
}

async function roundTrip([language, text]: [Language, string]) {
  const { pcm, first } = await voice(text, language, VOICES[0].id);
  report(first < 900, `voice, ${language}: first sound after ${first} ms`);
  const audio = Buffer.concat([to16k(pcm), Buffer.alloc(32_000 * 1.5)]); // then 1.5 s of silence
  let lastWord = 0;
  const heard: string[] = [];
  const failure = await new Promise<string | null>((resolve) => {
    const stt = new SpeechToText('Auto', {
      onSpeechStart() {}, onSpeechEnd() { lastWord = Date.now() - PAUSE_MS.normal; }, onPartial() {},
      onFinal(t) { heard.push(t); }, onError(e) { resolve(e.message); },
    });
    void (async () => {
      await wait(1200);
      for (let i = 0; i < audio.length; i += 3200) { stt.send(audio.subarray(i, i + 3200)); await wait(100); }
      await wait(1500);
      stt.close();
      resolve(null);
    })();
  });
  if (failure) return report(false, failure);
  const got = heard.join(' ');
  const detected = detectLanguage(got, language === 'English' ? 'Hindi' : 'English');
  report(detected === language && lastWord > 0, `speech to text, ${language}: heard "${got}" as ${detected}`);
}

async function model() {
  const t = Date.now();
  let first = 0, text = '';
  for await (const c of streamChat({ messages: [{ role: 'system', content: 'Reply in one short sentence.' }, { role: 'user', content: 'Say hello.' }], maxTokens: 60 })) {
    if ('text' in c) { first ||= Date.now() - t; text += c.text; }
  }
  report(first > 0 && first < 1200, `${MODELS.chat}: first words after ${first} ms ("${text.trim().slice(0, 50)}")`);
  let tool = '';
  for await (const c of streamChat({ messages: [{ role: 'system', content: 'Use the tools to help the customer.' }, { role: 'user', content: 'Check order ORD-101. My phone ends in 4321.' }], tools: TOOL_SCHEMAS, maxTokens: 200 })) {
    if ('toolCalls' in c) tool = c.toolCalls.map((x) => `${x.function.name}(${x.function.arguments})`).join(' ');
  }
  report(/get_order_details.*4321/.test(tool), `tool calling: ${tool || 'no tool was called'}`);
}

async function speeds() {
  const [slow, fast] = await Promise.all([0.7, 1.3].map((s) => voice(LINES[0][1], 'English', VOICES[0].id, s)));
  const ratio = msOfAudio(slow.pcm.length) / msOfAudio(fast.pcm.length);
  report(ratio > 1.5, `speed: the same line is ${ratio.toFixed(2)} times longer at 0.7x than at 1.3x`);
}
const others = async () => { for (const v of VOICES.slice(1)) report((await voice('Hello from Aura.', 'English', v.id)).pcm.length > 0, `voice ${v.name} works`); };

const jobs = await Promise.allSettled([model(), speeds(), others(), ...LINES.map(roundTrip)]);
for (const j of jobs) if (j.status === 'rejected') report(false, String(j.reason?.message ?? j.reason));
console.log(bad ? `\n${bad} problem(s). If English was heard in Hindi letters, set STT_AUTO_LANGUAGE=auto in .env and run this again.` : '\nEverything works. Start the app with npm run dev.');
process.exit(bad ? 1 : 0);
