import { useState } from 'react';
import type { CallListItem } from '../../../shared/types.ts';
import { clock, intentName, needsFollowUp, when } from '../format.ts';

interface Props { calls: CallListItem[]; openId: string | null; onOpen(id: string): void }

export function CallsCard({ calls, openId, onOpen }: Props) {
  const [onlyFollowUp, setOnlyFollowUp] = useState(false);
  const shown = onlyFollowUp ? calls.filter(needsFollowUp) : calls;
  return (
    <section className="card calls" aria-label="Call history">
      <header className="card-head"><h2>Calls</h2></header>
      <div className="chips">
        <button className="chip" aria-pressed={!onlyFollowUp} onClick={() => setOnlyFollowUp(false)}>All</button>
        <button className="chip" aria-pressed={onlyFollowUp} onClick={() => setOnlyFollowUp(true)}>Needs follow-up</button>
      </div>
      <ul className="scroll">
        {shown.map((c) => (
          <li key={c.id}>
            <button className="row" aria-current={c.id === openId} onClick={() => onOpen(c.id)}>
              <span className="cover small score" data-tone={c.record?.voice_settings.tone}>{c.score ?? '–'}</span>
              <span className="row-text">
                <b>{intentName(c.record?.customer_intent)}</b>
                <span>{[c.record?.order_id, c.ended_at && clock(c.ended_at - c.started_at), when(c.started_at)].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="empty">{onlyFollowUp ? 'No call needs follow-up.' : 'Finished calls are listed here with their quality score.'}</p>}
    </section>
  );
}
