// Text to speech. One streaming request per sentence, which is what lets speed
// and voice change between two replies and lets an interruption cancel instantly.
import { config, MODELS } from '../config.ts';
import type { Language, VoiceSettings } from '../../shared/types.ts';
import { toSpeech } from '../call/speech.ts';
import { fromStatus, ProviderError } from './errors.ts';

export const TTS_RATE = 24_000; // samples per second, 16-bit mono
export const msOfAudio = (bytes: number) => (bytes / 2 / TTS_RATE) * 1000;

export type SpeechStyle = Pick<VoiceSettings, 'speed' | 'voice'> & { language: Language };

// Fixed lines (greeting, "one moment") are kept so they start instantly and cost nothing twice.
const cache = new Map<string, Buffer>();
const CACHE_LIMIT = 80;

async function request(text: string, style: SpeechStyle, signal?: AbortSignal): Promise<Response> {
  const hindi = style.language !== 'English';
  const res = await fetch(`${config.sarvamUrl}/text-to-speech/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'api-subscription-key': config.sarvamKey },
    body: JSON.stringify({
      text: toSpeech(text),
      model: MODELS.tts,
      language_code: hindi ? 'hi-IN' : 'en-IN',
      speaker: style.voice,
      pace: style.speed,
      speech_sample_rate: TTS_RATE,
      output_audio_codec: 'linear16',
      enable_preprocessing: true,
    }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error('[tts]', res.status, (await res.text()).slice(0, 300));
    throw fromStatus('Voice', res.status);
  }
  return res;
}

export async function* speak(text: string, style: SpeechStyle, signal?: AbortSignal, keep = false): AsyncGenerator<Buffer> {
  const key = `${style.voice}|${style.speed}|${style.language}|${text}`;
  const cached = cache.get(key);
  if (cached) { yield cached; return; }

  let res: Response;
  try {
    res = await request(text, style, signal);
  } catch (err) {
    if (signal?.aborted || (err instanceof ProviderError && !err.retryable)) throw err;
    res = await request(text, style, signal).catch((e) => {
      throw signal?.aborted || e instanceof ProviderError ? e : new ProviderError('The voice service cannot be reached.', true);
    });
  }

  const all: Buffer[] = [];
  let odd: Buffer = Buffer.alloc(0);
  let first = true;
  for await (const part of res.body!) {
    let chunk = Buffer.concat([odd, part]);
    if (first && chunk.length < 44) { odd = chunk; continue; }
    // linear16 should be bare samples, but skip a WAV header if one is sent or it plays as a click.
    if (first && chunk.toString('latin1', 0, 4) === 'RIFF') chunk = chunk.subarray(44);
    first = false;
    // A network chunk can end halfway through a 16-bit sample. Carry that byte over.
    const even = chunk.length & ~1;
    odd = chunk.subarray(even);
    if (even) { const out = chunk.subarray(0, even); all.push(out); yield out; }
  }
  if (keep) {
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(key, Buffer.concat(all));
  }
}

/** A complete WAV file, for the preview buttons. */
export async function speakWav(text: string, style: SpeechStyle): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const chunk of speak(text, style, undefined, true)) parts.push(chunk);
  const pcm = Buffer.concat(parts);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(TTS_RATE, 24); head.writeUInt32LE(TTS_RATE * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
