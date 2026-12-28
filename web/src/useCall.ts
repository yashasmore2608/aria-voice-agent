// The browser's half of a live call: one WebSocket, the microphone and the player.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CallDetail, CallStatus, ClientEvent, Handoff, Order, ServerEvent, TranscriptEntry } from '../../shared/types.ts';
import { MicError, openMic, Player } from './audio.ts';

export interface LiveCall {
  id: string | null;
  status: CallStatus;
  startedAt: number;
  entries: TranscriptEntry[];
  partial: string;
  verified: { order_id: string; customer: string } | null;
  handoff: Handoff | null;
  writingUp: boolean;
}

const fresh = (): LiveCall => ({
  id: null, status: 'connecting', startedAt: Date.now(), entries: [], partial: '', verified: null, handoff: null, writingUp: false,
});

interface Hooks {
  onOrders(orders: Order[]): void;
  onRecord(call: CallDetail): void;
  onError(message: string): void;
}

export function useCall(hooks: Hooks) {
  const [call, setCall] = useState<LiveCall | null>(null);
  const [muted, setMuted] = useState(false);
  const latest = useRef(hooks);
  latest.current = hooks;
  const parts = useRef<{ ws: WebSocket; mic: Awaited<ReturnType<typeof openMic>>; player: Player } | null>(null);

  const patch = useCallback((change: Partial<LiveCall>) => setCall((c) => c && { ...c, ...change }), []);

  const releaseAudio = useCallback(() => {
    parts.current?.mic.close();
    parts.current?.player.close();
    parts.current = null;
  }, []);

  const start = useCallback(async () => {
    if (parts.current) return;
    setCall(fresh());
    setMuted(false);
    let ws: WebSocket | null = null;
    const send = (event: ClientEvent) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event)); };
    let mic;
    try {
      mic = await openMic((pcm) => { if (ws?.readyState === WebSocket.OPEN) ws.send(pcm); });
    } catch (err) {
      setCall(null);
      latest.current.onError(err instanceof MicError ? err.message : 'The microphone could not be opened.');
      return;
    }
    const player = new Player({
      started: (reply_id) => send({ type: 'playback_started', reply_id }),
      finished: (reply_id) => send({ type: 'playback_finished', reply_id }),
      stopped: (reply_id, played_ms) => send({ type: 'playback_stopped', reply_id, played_ms }),
    });
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/call`);
    ws.binaryType = 'arraybuffer';
    parts.current = { ws, mic, player };

    let over = false;
    ws.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) { if (!over) player.push(data); return; }
      const e = JSON.parse(data) as ServerEvent;
      switch (e.type) {
        case 'ready': return patch({ id: e.call_id, startedAt: Date.now() });
        case 'status': return patch({ status: e.status });
        case 'partial': return patch({ partial: e.text });
        case 'entry': return setCall((c) => {
          if (!c) return c;
          const i = c.entries.findIndex((x) => x.id === e.entry.id);
          return { ...c, entries: i < 0 ? [...c.entries, e.entry].sort((a, b) => a.id - b.id) : c.entries.with(i, e.entry) };
        });
        case 'reply_start': return player.begin(e.reply_id);
        case 'reply_end': return player.end();
        case 'duck': return player.duck(e.on);
        case 'stop_audio': return player.stop();
        case 'verified': return patch({ verified: { order_id: e.order_id, customer: e.customer } });
        case 'orders': return latest.current.onOrders(e.orders);
        case 'handoff': return patch({ handoff: e.handoff });
        case 'error':
          latest.current.onError(e.message);
          if (e.fatal) over = true;
          return;
        case 'ended':
          over = true;
          releaseAudio();
          return patch({ status: 'ended', partial: '', writingUp: true });
        case 'record':
          setCall(null);
          return latest.current.onRecord(e.call);
      }
    };
    ws.onclose = () => {
      releaseAudio();
      if (!over) latest.current.onError('The connection dropped. Please start the call again.');
      // Keep the screen if a call happened. Go back to the start if it never began.
      setCall((c) => (c?.id ? { ...c, status: 'ended', writingUp: false } : null));
    };
  }, [patch, releaseAudio]);

  const end = useCallback(() => {
    const ws = parts.current?.ws;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'end' } satisfies ClientEvent));
    else { ws?.close(); releaseAudio(); setCall(null); }
  }, [releaseAudio]);

  const settingsChanged = useCallback(() => {
    const ws = parts.current?.ws;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'settings_changed' } satisfies ClientEvent));
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => { parts.current?.mic.mute(!m); return !m; }), []);

  useEffect(() => () => { parts.current?.ws.close(); releaseAudio(); }, [releaseAudio]);

  return { call, start, end, settingsChanged, muted, toggleMute, clear: () => setCall(null) };
}
