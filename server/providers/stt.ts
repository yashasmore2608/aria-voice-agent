// Live speech to text over one WebSocket per call. Sarvam's own voice activity
// detector decides when the customer starts and stops talking.
import WebSocket from 'ws';
import { config, MODELS } from '../config.ts';
import type { LanguageSetting } from '../../shared/types.ts';
import { ProviderError } from './errors.ts';

export interface SttHandlers {
  onSpeechStart(): void;
  onSpeechEnd(): void;
  onPartial(text: string): void;
  onFinal(text: string): void;
  onError(error: ProviderError): void;
}

/** Pause that ends a turn. Longer when the customer is reading out an ID, because people pause between digits. */
export const PAUSE_MS = { normal: 450, digits: 900 };

const KEYTERMS = ['ORD', 'order ID', 'Aura Skincare', 'Aria', 'Vitamin C Serum', 'BlueDart', 'Delhivery', 'COD', 'UPI', 'refund'];

// "auto" can pick any of 24 languages. Aria speaks two, and hi-IN with codemix covers both.
const codeFor = (language: LanguageSetting) => (language === 'English' ? 'en-IN' : 'hi-IN');

export class SpeechToText {
  private ws: WebSocket | null = null;
  private waiting: Buffer[] = [];
  private closed = false;
  private retried = false;
  private pauseMs = PAUSE_MS.normal;
  private language: LanguageSetting;
  private handlers: SttHandlers;

  constructor(language: LanguageSetting, handlers: SttHandlers) {
    this.language = language;
    this.handlers = handlers;
    this.connect();
  }

  private connect() {
    const params = new URLSearchParams({
      model: MODELS.stt,
      language_code: codeFor(this.language),
      mode: 'codemix', // English words in Latin letters, Hindi words in Devanagari
      stream_type: 'fast',
      sample_rate: '16000',
      encoding: 'linear16',
      silence_duration_ms: String(this.pauseMs),
      min_speech_duration_ms: '200',
      threshold: '0.4', // a little stricter than the default, to ignore room noise
      keyterms: JSON.stringify(KEYTERMS),
    });
    const ws = new WebSocket(`${config.sarvamUrl.replace(/^http/, 'ws')}/speech-to-text-realtime/ws?${params}`, {
      headers: { 'api-subscription-key': config.sarvamKey },
      handshakeTimeout: 8000,
    });
    this.ws = ws;
    ws.on('open', () => { for (const pcm of this.waiting.splice(0)) ws.send(pcm); });
    ws.on('message', (raw) => this.onMessage(JSON.parse(raw.toString())));
    ws.on('error', (err) => console.error('[stt]', err.message));
    ws.on('close', (code, reason) => this.onClose(code, reason.toString()));
  }

  private onMessage(msg: { event: string; text?: string; message?: string; code?: string; is_fatal?: boolean }) {
    switch (msg.event) {
      case 'vad.speech_start': return this.handlers.onSpeechStart();
      case 'vad.speech_end': return this.handlers.onSpeechEnd();
      case 'transcript.partial': return this.handlers.onPartial(msg.text ?? '');
      case 'transcript.final': return this.handlers.onFinal((msg.text ?? '').trim());
      case 'error': console.error('[stt]', msg.code, msg.message);
    }
  }

  private onClose(code: number, reason: string) {
    if (this.closed) return;
    // 1003 and 4000 mean a bad key, no credits or a bad request. Trying again cannot help.
    if (!this.retried && code !== 1003 && code !== 4000) {
      this.retried = true;
      console.warn(`[stt] dropped (${code} ${reason}), reconnecting once`);
      return this.connect();
    }
    this.closed = true;
    this.handlers.onError(new ProviderError(
      code === 1003 ? 'Speech recognition: the Sarvam API key is invalid or its credits have run out.'
        : 'Speech recognition is not responding.', false));
  }

  send(pcm: Buffer) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
    else if (this.waiting.length < 100) this.waiting.push(pcm); // about 10 seconds while connecting
  }

  get pause() { return this.pauseMs; }

  setPause(ms: number) {
    if (ms === this.pauseMs) return;
    this.pauseMs = ms;
    this.update({ silence_duration_ms: ms });
  }

  setLanguage(language: LanguageSetting) {
    if (language === this.language) return;
    this.language = language;
    this.update({ language_code: codeFor(language) });
  }

  private update(change: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ event: 'config.update', ...change }));
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}
