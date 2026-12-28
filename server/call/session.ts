// One live call: microphone in, Aria's voice out, and everything about timing.
//
//   listening --customer finishes--> thinking --first audio plays--> speaking --audio ends--> listening
//
// If the customer talks while Aria is speaking, her volume drops at once. She
// only stops when real words arrive, so a cough or "hmm" does not cut her off.
import type { WebSocket } from 'ws';
import { config } from '../config.ts';
import { createCall, listOrders, saveCall } from '../db.ts';
import { Brain } from '../agent/brain.ts';
import { digitsOf, type ToolResult } from '../agent/tools.ts';
import { GREETING, LINES } from '../agent/prompt.ts';
import { PAUSE_MS, SpeechToText } from '../providers/stt.ts';
import { msOfAudio, speak } from '../providers/tts.ts';
import { ProviderError } from '../providers/errors.ts';
import { writeRecord } from '../review/record.ts';
import { scoreCall } from '../review/score.ts';
import { getSettings, loadSettings } from '../settings.ts';
import { isBackchannel, isGoodbye, isInterruption, looksUnfinished } from './language.ts';
import type { CallDetail, CallStatus, ClientEvent, Latency, ServerEvent, ToolName, TranscriptEntry, VoiceSettings } from '../../shared/types.ts';

type AriaEntry = Extract<TranscriptEntry, { kind: 'aria' }>;
type NewEntry = TranscriptEntry extends infer T ? T extends TranscriptEntry ? Omit<T, 'id' | 'at'> : never : never;

interface Reply {
  id: number;
  abort: AbortController;
  /** One line per stretch of speech. A tool call starts a new line, so the transcript shows the true order. */
  entries: AriaEntry[];
  newLine: boolean;
  sentences: { text: string; ms: number; entry: AriaEntry }[];
  /** Sentences are fetched in parallel but sent in order through this chain. */
  queue: Promise<void>;
  playingSince: number | null;
  allSent: boolean;
  endsCall: string | null;
  marks: { speechEnd: number; heard: number; firstText: number; firstAudio: number } | null;
}

const HOLD_MS = 1300;
const ASKED_FOR_DIGITS = /order id|order number|digits|phone number|अंक|नंबर|order ID/i;

/** Starts a request now, so the next sentence is ready before the current one ends. */
function prefetch(source: AsyncGenerator<Buffer>): AsyncGenerator<Buffer> {
  const chunks: Buffer[] = [];
  let done = false, failure: unknown = null, wake = () => {};
  void (async () => {
    try { for await (const c of source) { chunks.push(c); wake(); } }
    catch (err) { failure = err; }
    finally { done = true; wake(); }
  })();
  return (async function* () {
    for (let i = 0; ; ) {
      while (i < chunks.length) yield chunks[i++];
      if (failure) throw failure;
      if (done) return;
      await new Promise<void>((resolve) => { wake = resolve; });
    }
  })();
}

export class CallSession {
  private socket: WebSocket;
  private brain!: Brain;
  private stt!: SpeechToText;
  private call!: CallDetail;
  private reply: Reply | null = null;
  private stopped: Reply | null = null;
  private replyCount = 0;
  private status: CallStatus = 'connecting';
  private settings: VoiceSettings = getSettings();

  private customerIsTalking = false;
  private speechEndedAt = 0;
  private held = '';
  private checkedIn = false;
  private failures = 0;
  private over = false;

  private silenceTimer?: NodeJS.Timeout;
  private holdTimer?: NodeJS.Timeout;
  private duckTimer?: NodeJS.Timeout;
  private playbackTimer?: NodeJS.Timeout;
  private limitTimer?: NodeJS.Timeout;

  constructor(socket: WebSocket) { this.socket = socket; }

  async start() {
    const startedAt = Date.now();
    const [id, settings] = await Promise.all([createCall(startedAt), loadSettings()]);
    this.settings = settings;
    this.call = {
      id, started_at: startedAt, ended_at: null, end_reason: null,
      record: null, score: null, handoff: null, transcript: [],
    };
    this.brain = new Brain(this.call.id);
    if (this.settings.language !== 'Auto') this.brain.detected = this.settings.language;
    this.stt = new SpeechToText(this.settings.language, {
      onSpeechStart: () => this.onSpeechStart(),
      onSpeechEnd: () => this.onSpeechEnd(),
      onPartial: (text) => this.onPartial(text),
      onFinal: (text) => this.onFinal(text),
      onError: (err) => this.fail(err),
    });
    this.limitTimer = setTimeout(() => {
      this.add({ kind: 'note', note: 'error', text: 'The call reached the demo time limit.' });
      void this.finish('time_limit');
    }, config.maxCallMs);
    this.send({ type: 'ready', call_id: this.call.id });
    this.sayLine(GREETING[this.settings.tone][this.brain.language]);
  }

  // ---- Browser side ----

  onAudio(pcm: Buffer) { if (!this.over) this.stt?.send(pcm); }

  onClient(event: ClientEvent) {
    switch (event.type) {
      case 'end': return void this.finish('customer_ended');
      // The save may have reached another copy of the server, so fetch it here too.
      case 'settings_changed':
        return void loadSettings().then((s) => this.onSettings(s), (err) => console.error('[call] could not reload settings', err));
      case 'playback_started': return this.onPlaybackStarted(event.reply_id);
      case 'playback_finished': return this.onPlaybackFinished(event.reply_id);
      case 'playback_stopped': return this.onPlaybackStopped(event.reply_id, event.played_ms);
    }
  }

  onSettings(next: VoiceSettings) {
    const before = this.settings;
    this.settings = next;
    if (this.over || !this.call) return;
    this.stt.setLanguage(next.language);
    const changed = [
      next.speed !== before.speed && `speed ${next.speed}x`,
      next.tone !== before.tone && `tone ${next.tone}`,
      next.voice !== before.voice && 'a new voice',
      next.language !== before.language && `language ${next.language}`,
      next.reply_length !== before.reply_length && `${next.reply_length.toLowerCase()} replies`,
      next.custom_instructions !== before.custom_instructions && 'new custom instructions',
    ].filter(Boolean);
    if (changed.length) this.add({ kind: 'note', note: 'settings', text: `From the next reply: ${changed.join(', ')}` });
  }

  sendOrders = async () => this.send({ type: 'orders', orders: await listOrders() });

  // ---- Listening ----

  private get isPlaying() { return this.reply?.playingSince != null; }

  private onSpeechStart() {
    this.customerIsTalking = true;
    clearTimeout(this.silenceTimer);
    clearTimeout(this.holdTimer);
    if (this.isPlaying) this.send({ type: 'duck', on: true });
  }

  private onSpeechEnd() {
    this.customerIsTalking = false;
    // The event arrives after the pause, so the customer really stopped that much earlier.
    this.speechEndedAt = Date.now() - this.stt.pause;
    clearTimeout(this.duckTimer);
    this.duckTimer = setTimeout(() => this.onFinal(''), 2000); // no transcript ever came: it was noise
  }

  private onPartial(text: string) {
    this.send({ type: 'partial', text: `${this.held} ${text}`.trim() });
    if (this.isPlaying && isInterruption(text, this.textOf(this.reply!))) this.interrupt();
  }

  private onFinal(text: string) {
    if (this.over) return;
    clearTimeout(this.duckTimer);
    this.send({ type: 'duck', on: false });
    this.send({ type: 'partial', text: '' });
    if (!text) {
      if (this.held) this.releaseHeld();
      else if (this.status === 'listening') this.armSilence();
      return;
    }

    if (this.reply) {
      if (this.isPlaying) {
        // "Yes" over Aria's last syllable is an answer. In the middle of her reply it is just "I'm listening".
        const answer = isBackchannel(text) && this.reply.allSent && this.msLeft(this.reply) < 1200;
        if (!answer && !isInterruption(text, this.textOf(this.reply))) return;
      } else if (isBackchannel(text)) return;
      this.interrupt();
    }

    this.held = `${this.held} ${text}`.trim();
    if (this.soundsUnfinished(this.held)) {
      this.holdTimer = setTimeout(() => this.releaseHeld(), HOLD_MS);
    } else this.releaseHeld();
  }

  private soundsUnfinished(text: string) {
    if (looksUnfinished(text)) return true;
    // An order ID has 3 digits, the phone check has 4, both together have 7.
    const digits = digitsOf(text).length;
    return ASKED_FOR_DIGITS.test(this.brain.ctx.lastAriaLine) && digits > 0 && digits < 7 && digits !== 3 && digits !== 4;
  }

  private releaseHeld() {
    clearTimeout(this.holdTimer);
    const text = this.held;
    this.held = '';
    if (!text || this.over) return;
    this.checkedIn = false;
    this.brain.hear(text);
    this.add({ kind: 'customer', text, language: this.brain.detected });
    void this.answer(text);
  }

  // ---- Speaking ----

  private newReply(): Reply {
    clearTimeout(this.silenceTimer);
    this.reply = {
      id: ++this.replyCount, abort: new AbortController(), entries: [], newLine: true, sentences: [], queue: Promise.resolve(),
      playingSince: null, allSent: false, endsCall: null, marks: null,
    };
    return this.reply;
  }

  private async answer(customerText: string) {
    const reply = this.newReply();
    this.stopped = null; // too late to correct the previous reply now
    reply.marks = { speechEnd: this.speechEndedAt || Date.now(), heard: Date.now(), firstText: 0, firstAudio: 0 };
    this.setStatus('thinking');
    let usedTool = false;
    try {
      for await (const event of this.brain.reply(reply.abort.signal)) {
        if (event.type === 'sentence') {
          reply.marks.firstText ||= Date.now();
          this.speakSentence(reply, event.text, event.fixed);
        } else if (event.type === 'blocked') {
          this.add({ kind: 'note', note: 'guard', text: `Stopped before speaking: "${event.original}" ${event.why}` });
        } else {
          usedTool = true;
          reply.newLine = true;
          await this.onTool(event.name, event.args, event.result);
        }
      }
      if (reply.abort.signal.aborted) return;
      if (this.brain.ctx.handoff) reply.endsCall = 'handed_off';
      else if (isGoodbye(customerText) && !usedTool && !this.brain.ctx.lastAriaLine.includes('?')) reply.endsCall = 'completed';
      await this.finishSending(reply);
      this.failures = 0;
    } catch (err) {
      if (!reply.abort.signal.aborted) this.recover(err);
    }
  }

  private async onTool(name: ToolName, args: Record<string, unknown>, result: ToolResult) {
    const { ctx } = this.brain;
    this.add({
      kind: 'tool', tool: name, args, ok: result.ok,
      result: result.ok ? String(result.status ?? 'Done') : String(result.error),
    });
    if (!result.ok) return;
    if (name === 'get_order_details') this.send({ type: 'verified', order_id: String(result.order_id), customer: String(result.customer_name) });
    if (name === 'cancel_order') await this.sendOrders();
    if (name === 'transfer_to_human' && ctx.handoff) {
      this.call.handoff = ctx.handoff;
      this.send({ type: 'handoff', handoff: ctx.handoff });
    }
  }

  /** A line with fixed wording: greeting, check-in, goodbye. */
  private sayLine(text: string, endsCall: string | null = null) {
    const reply = this.newReply();
    reply.endsCall = endsCall;
    this.brain.said(text);
    this.speakSentence(reply, text, true);
    this.finishSending(reply).catch((err) => { if (!reply.abort.signal.aborted) this.recover(err); });
  }

  private speakSentence(reply: Reply, text: string, keep = false) {
    if (reply.abort.signal.aborted) return;
    const { speed, voice } = getSettings();
    const audio = prefetch(speak(text, { speed, voice, language: this.brain.language }, reply.abort.signal, keep));
    // The line gets its place now but stays hidden until its audio starts.
    if (reply.newLine) {
      reply.newLine = false;
      reply.entries.push(this.add({ kind: 'aria', text: '', language: this.brain.language }, false) as AriaEntry);
    }
    const entry = reply.entries.at(-1)!;
    const sentence = { text, ms: 0, entry };
    const send = async () => {
      for await (const chunk of audio) {
        if (reply.abort.signal.aborted) return;
        if (reply.sentences.length === 0) {
          if (reply.marks) reply.marks.firstAudio = Date.now();
          this.send({ type: 'reply_start', reply_id: reply.id });
        }
        if (reply.sentences.at(-1) !== sentence) {
          reply.sentences.push(sentence);
          entry.text += `${entry.text ? ' ' : ''}${text}`;
          this.send({ type: 'entry', entry });
        }
        sentence.ms += msOfAudio(chunk.length);
        this.socket.send(chunk);
      }
    };
    reply.queue = reply.queue.then(send);
    reply.queue.catch(() => {}); // reported by finishSending
  }

  private async finishSending(reply: Reply) {
    await reply.queue;
    if (reply.abort.signal.aborted) return;
    reply.allSent = true;
    this.send({ type: 'reply_end', reply_id: reply.id });
    // If the browser never reports the end (a sleeping tab), move on anyway.
    clearTimeout(this.playbackTimer);
    this.playbackTimer = setTimeout(() => this.onPlaybackFinished(reply.id), this.totalMs(reply) + 5000);
  }

  private textOf = (reply: Reply) => reply.sentences.map((s) => s.text).join(' ');
  private totalMs = (reply: Reply) => reply.sentences.reduce((sum, s) => sum + s.ms, 0);
  private msLeft = (reply: Reply) => this.totalMs(reply) - (Date.now() - (reply.playingSince ?? Date.now()));

  private onPlaybackStarted(id: number) {
    const reply = this.reply;
    if (reply?.id !== id || reply.playingSince) return;
    reply.playingSince = Date.now();
    this.setStatus('speaking');
    const [first] = reply.entries;
    if (reply.marks && first) {
      const { speechEnd, heard, firstText, firstAudio } = reply.marks;
      const latency: Latency = {
        total: Date.now() - speechEnd, turn_end: heard - speechEnd, llm: firstText - heard, tts: firstAudio - firstText,
      };
      first.latency = latency;
      this.send({ type: 'entry', entry: first });
    }
  }

  private onPlaybackFinished(id: number) {
    const reply = this.reply;
    if (reply?.id !== id || this.over) return;
    clearTimeout(this.playbackTimer);
    this.reply = null;
    if (reply.endsCall) return void this.finish(reply.endsCall);
    this.stt.setPause(ASKED_FOR_DIGITS.test(this.brain.ctx.lastAriaLine) ? PAUSE_MS.digits : PAUSE_MS.normal);
    this.setStatus('listening');
    if (!this.customerIsTalking) this.armSilence();
  }

  // ---- Interruptions ----

  private interrupt() {
    const reply = this.reply;
    if (!reply) return;
    reply.abort.abort();
    this.reply = null;
    clearTimeout(this.playbackTimer);
    if (reply.playingSince) {
      this.stopped = reply;
      this.trimToHeard(reply, Date.now() - reply.playingSince); // corrected below by the browser's exact figure
    } else {
      // Aria had not started speaking, so the customer heard nothing.
      this.showOnly(reply, []);
    }
    this.send({ type: 'stop_audio' });
    this.setStatus('listening');
  }

  private onPlaybackStopped(id: number, playedMs: number) {
    if (this.stopped?.id === id) this.trimToHeard(this.stopped, playedMs, true);
    this.stopped = null;
  }

  /** Cuts the transcript, and Aria's own memory, back to what was actually heard. */
  private trimToHeard(reply: Reply, playedMs: number, correction = false) {
    let left = playedMs;
    const heard: { entry: AriaEntry; text: string }[] = [];
    for (const s of reply.sentences) {
      if (left >= s.ms) heard.push(s);
      else {
        const words = s.text.split(' ');
        const n = Math.floor((left / s.ms) * words.length);
        if (n > 0) heard.push({ entry: s.entry, text: `${words.slice(0, n).join(' ')}…` });
        break;
      }
      left -= s.ms;
    }
    const text = heard.map((h) => h.text).join(' ');
    if (correction) this.brain.correctHeard(text); else this.brain.onlyHeard(text);
    this.showOnly(reply, heard);
    const last = heard.at(-1)?.entry;
    if (last) {
      last.interrupted = true;
      this.send({ type: 'entry', entry: last });
    }
  }

  private showOnly(reply: Reply, parts: { entry: AriaEntry; text: string }[]) {
    for (const entry of reply.entries) {
      entry.text = parts.filter((p) => p.entry === entry).map((p) => p.text).join(' ');
      entry.interrupted = undefined;
      this.send({ type: 'entry', entry });
    }
  }

  // ---- Silence ----

  private armSilence() {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (this.over || this.reply || this.customerIsTalking || this.held) return;
      const lines = this.checkedIn ? LINES.silentGoodbye : LINES.stillThere;
      this.add({ kind: 'note', note: 'silence', text: this.checkedIn ? 'Still no reply, so Aria ended the call' : 'The customer went quiet' });
      this.sayLine(lines[this.brain.language], this.checkedIn ? 'silence' : null);
      this.checkedIn = true;
    }, config.silenceMs);
  }

  // ---- Trouble ----

  private recover(err: unknown) {
    const problem = err instanceof ProviderError ? err : new ProviderError('Something went wrong on our side.', true);
    if (!(err instanceof ProviderError)) console.error('[call]', err);
    if (!problem.retryable || ++this.failures >= 2) return this.fail(problem);
    this.send({ type: 'error', message: `${problem.message} Trying again.`, fatal: false });
    this.add({ kind: 'note', note: 'error', text: problem.message });
    this.sayLine(LINES.trouble[this.brain.language]);
  }

  private fail(problem: ProviderError) {
    if (this.over) return;
    this.send({ type: 'error', message: problem.message, fatal: true });
    this.add({ kind: 'note', note: 'error', text: problem.message });
    void this.finish('error');
  }

  // ---- Ending ----

  async finish(reason: string) {
    if (this.over || !this.call) return;
    this.over = true;
    for (const t of [this.silenceTimer, this.holdTimer, this.duckTimer, this.playbackTimer, this.limitTimer]) clearTimeout(t);
    this.reply?.abort.abort();
    if (this.reply?.playingSince) this.trimToHeard(this.reply, Date.now() - this.reply.playingSince);
    this.stt?.close();
    this.send({ type: 'stop_audio' });
    this.setStatus('ended');
    this.send({ type: 'ended', reason });

    const { call } = this;
    call.ended_at = Date.now();
    call.end_reason = reason;
    call.transcript = call.transcript.filter((e) => e.kind !== 'aria' || e.text);
    try {
      await saveCall(call); // the transcript is safe even if the write-up below fails
      const facts = { verified: [...this.brain.ctx.verified.values()], settings: getSettings() };
      [call.record, call.score] = await Promise.all([writeRecord(call, facts), scoreCall(call, facts)]);
      await saveCall(call);
      this.send({ type: 'record', call });
    } catch (err) {
      console.error('[call] could not save', err);
      this.send({ type: 'error', message: 'The call record could not be saved.', fatal: false });
    }
    this.socket.close(1000);
  }

  // ---- Helpers ----

  private add(entry: NewEntry, show = true): TranscriptEntry {
    const full = { id: this.call.transcript.length + 1, at: Date.now() - this.call.started_at, ...entry } as TranscriptEntry;
    this.call.transcript.push(full);
    if (show) this.send({ type: 'entry', entry: full });
    return full;
  }

  private setStatus(status: CallStatus) {
    if (this.status === status) return;
    this.status = status;
    this.send({ type: 'status', status });
  }

  private send(event: ServerEvent) {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(event));
  }
}
