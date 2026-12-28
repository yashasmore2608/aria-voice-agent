import { useEffect, useRef } from 'react';
import type { LiveCall } from '../useCall.ts';
import { clock, seconds } from '../format.ts';
import { ToolLine } from './ToolLine.tsx';
import { HandoffCard } from './HandoffCard.tsx';

/** The call as it happens: Aria's lines in full white, the customer's slightly dimmed. */
export function LiveTranscript({ call }: { call: LiveCall }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    if (follow.current) box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' });
  }, [call.entries, call.partial, call.handoff]);

  return (
    <div className="call-screen scroll" ref={box} aria-live="polite" aria-label="Live transcript"
      onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120; }}>
      {call.entries.map((e) => {
        if (e.kind === 'tool') return <p key={e.id} className="aside"><ToolLine entry={e} /></p>;
        if (e.kind === 'note') return <p key={e.id} className="aside">{e.text}</p>;
        if (!e.text) return null;
        return (
          <div key={e.id} className={`line ${e.kind}`}>
            <p className="who">
              {e.kind === 'aria' ? 'Aria' : 'Customer'} {clock(e.at)}
              {e.kind === 'aria' && e.latency && <b title={`Pause ${e.latency.turn_end} ms, model ${e.latency.llm} ms, voice ${e.latency.tts} ms`}>answered in {seconds(e.latency.total)}</b>}
              {e.kind === 'aria' && e.interrupted && <b>interrupted</b>}
            </p>
            <p className="words" lang={e.language === 'English' ? 'en' : 'hi'}>{e.text}</p>
          </div>
        );
      })}
      {call.partial && <div className="line customer partial"><p className="who">Customer</p><p className="words">{call.partial}</p></div>}
      {!call.entries.length && <p className="aside">Connecting to Aria…</p>}
      {call.handoff && <HandoffCard handoff={call.handoff} />}
      {call.status === 'ended' && <p className="aside">{call.writingUp ? 'Call ended. Writing the record and scoring the call…' : 'Call ended.'}</p>}
    </div>
  );
}
