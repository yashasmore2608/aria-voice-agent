// Runs whole calls through the real session code, against the fake provider.
// The browser is played by a small object that "listens" to audio in real time.
// Each test file gets its own fake server and database, so files run in parallel.
import { EventEmitter } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import type { WebSocket } from 'ws';
import { startFake, fakeModel } from '../scripts/fake-sarvam.ts';
import type { CallDetail, ServerEvent, TranscriptEntry } from '../shared/types.ts';

export const fake = await startFake();
process.env.SARVAM_BASE_URL = fake.url;
process.env.SARVAM_API_KEY = 'test';
process.env.SILENCE_MS = '500';
const { CallSession } = await import('../server/call/session.ts');
export const { initDb, resetOrders, findOrder, getCall, listCalls, writeSetting } = await import('../server/db.ts');
export const { updateSettings, resetSettings, getSettings } = await import('../server/settings.ts');

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(check: () => unknown, what: string, ms = 6000) {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`); await wait(5); }
}

/** Plays audio 20x faster than real life unless told otherwise. */
export class Browser extends EventEmitter {
  OPEN = 1; readyState = 1;
  events: ServerEvent[] = [];
  speedUp = 20;
  private reply = 0; private bytes = 0; private startedAt = 0; private timer?: NodeJS.Timeout;
  session = new CallSession(this as unknown as WebSocket);
  send(data: string | Buffer) {
    if (typeof data !== 'string') {
      if (!this.bytes) { this.startedAt = Date.now(); const id = this.reply; setTimeout(() => this.session.onClient({ type: 'playback_started', reply_id: id }), 1); }
      this.bytes += data.length; return;
    }
    const e = JSON.parse(data) as ServerEvent;
    this.events.push(e);
    if (e.type === 'reply_start') { this.reply = e.reply_id; this.bytes = 0; }
    if (e.type === 'reply_end') this.timer = setTimeout(() => this.session.onClient({ type: 'playback_finished', reply_id: e.reply_id }), this.bytes / 48 / this.speedUp - (Date.now() - this.startedAt));
    if (e.type === 'stop_audio') { clearTimeout(this.timer); if (this.bytes) this.session.onClient({ type: 'playback_stopped', reply_id: this.reply, played_ms: Date.now() - this.startedAt }); }
  }
  close() { this.readyState = 3; }
  of<T extends ServerEvent['type']>(type: T) { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
  get status() { return this.of('status').at(-1)?.status; }
  get lines() { return [...new Map(this.of('entry').map((e) => [e.entry.id, e.entry])).values()]; }
  get aria() { return this.lines.filter((l) => l.kind === 'aria' && l.text !== '').sort((x, y) => x.id - y.id) as Extract<TranscriptEntry, { kind: 'aria' }>[]; }
  get record(): CallDetail | undefined { return this.of('record')[0]?.call; }
  async open() { await this.session.start(); await until(() => this.status === 'listening' && fake.sockets.size > 0, 'greeting to finish'); return this; }
  async turn(text: string) { const n = this.aria.length; await fake.say(text, 4); await until(() => this.aria.length > n && ['listening', 'ended'].includes(this.status!), `a reply to "${text}"`); return this.aria.at(-1)!.text; }
}

export let b: Browser;

/** Call once per test file. */
export function useCalls() {
  beforeAll(initDb);
  beforeEach(async () => { await resetOrders(); await resetSettings(); fake.state.model = fakeModel; fake.state.failLlm = fake.state.failTts = 0; fake.state.llmRequests.length = fake.state.ttsRequests.length = fake.state.sttConfig.length = 0; b = new Browser(); });
  afterEach(async () => { await b.session.finish('customer_ended'); for (const ws of fake.sockets) ws.terminate(); await wait(10); });
  afterAll(() => fake.close());
}
