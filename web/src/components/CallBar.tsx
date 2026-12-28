import { useEffect, useState } from 'react';
import type { VoiceSettings } from '../../../shared/types.ts';
import type { useCall } from '../useCall.ts';
import { clock, seconds } from '../format.ts';
import { Bars, HangUp, Mic, MicOff, Phone } from './icons.tsx';

const WORDS = { connecting: 'Connecting', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', ended: 'Call ended' };

interface Props { live: ReturnType<typeof useCall>; onCall: boolean; settings: VoiceSettings | null; limit: number; onStart(): void; onShow(): void }

export function CallBar({ live, onCall, settings, limit, onStart, onShow }: Props) {
  const { call } = live;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!onCall) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [onCall]);

  const elapsed = onCall && call ? Math.max(0, now - call.startedAt) : 0;
  const times = call?.entries.flatMap((e) => (e.kind === 'aria' && e.latency ? [e.latency.total] : [])) ?? [];

  return (
    <footer className="bar" aria-label="Call controls">
      <button className="now" onClick={onShow} disabled={!call}>
        <span className="cover small"><Bars moving={call?.status === 'speaking'} /></span>
        <span className="row-text">
          <b>{call?.verified?.customer ?? (onCall ? 'New caller' : 'Aria')}</b>
          <span>{call?.verified ? `${call.verified.order_id} verified` : onCall ? 'Not verified yet' : 'Ready for a call'}</span>
        </span>
      </button>

      <div className="centre">
        <div className="buttons">
          <span className="status" data-status={onCall ? call?.status : 'idle'} role="status">{onCall && call ? WORDS[call.status] : ''}</span>
          {onCall
            ? <button className="main end" onClick={live.end} aria-label="End call"><HangUp /></button>
            : <button className="main" onClick={onStart} disabled={call?.writingUp} aria-label="Start call"><Phone /></button>}
          <button className="icon-button" onClick={live.toggleMute} disabled={!onCall} aria-pressed={live.muted} aria-label={live.muted ? 'Unmute microphone' : 'Mute microphone'}>
            {live.muted ? <MicOff size={20} /> : <Mic size={20} />}
          </button>
        </div>
        <div className="progress">
          <span>{clock(elapsed)}</span>
          <i><b style={{ width: `${Math.min(100, (elapsed / limit) * 100)}%` }} /></i>
          <span>{clock(limit)}</span>
        </div>
      </div>

      <div className="stats">
        <span><b>{times.length ? seconds(times.at(-1)!) : '–'}</b> last response</span>
        <span><b>{settings ? `${settings.speed}x` : '–'}</b> {settings?.tone ?? ''}</span>
      </div>
    </footer>
  );
}
