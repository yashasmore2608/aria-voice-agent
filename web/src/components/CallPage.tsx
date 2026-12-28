import { useState } from 'react';
import type { CallDetail, Finding } from '../../../shared/types.ts';
import { clock, intentName, seconds, when } from '../format.ts';
import { Back } from './icons.tsx';
import { HandoffCard } from './HandoffCard.tsx';
import { ToolLine } from './ToolLine.tsx';

const STATUS = { RESOLVED: 'Resolved', UNRESOLVED: 'Not resolved', ESCALATED: 'Handed to a person', ABANDONED: 'Customer never spoke' };

/** Marks the exact words that lost points inside a transcript line. */
function Marked({ text, findings }: { text: string; findings: Finding[] }) {
  const at = findings.length ? text.toLowerCase().indexOf(findings[0].quote.toLowerCase()) : -1;
  if (at < 0) return findings.length ? <mark>{text}</mark> : <>{text}</>;
  const end = at + findings[0].quote.length;
  return <>{text.slice(0, at)}<mark>{text.slice(at, end)}</mark>{text.slice(end)}</>;
}

export function CallPage({ call, onBack, backLabel }: { call: CallDetail; onBack(): void; backLabel: string }) {
  const [copied, setCopied] = useState(false);
  const { record, score } = call;
  const replies = call.transcript.flatMap((e) => (e.kind === 'aria' && e.latency ? [e.latency.total] : []));
  const average = replies.length ? replies.reduce((a, b) => a + b, 0) / replies.length : null;
  const facts = [
    call.id, record?.order_id, record && STATUS[record.resolution_status], record?.language,
    clock((call.ended_at ?? call.started_at) - call.started_at), average !== null && `${seconds(average)} average response`,
  ].filter(Boolean);
  const showLine = (id: number) => document.getElementById(`line-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });

  return (
    <div className="page scroll">
      <button className="back" onClick={onBack}><Back size={18} /> {backLabel}</button>
      <header className="hero call-hero">
        <div className="cover big score" aria-label={score ? `Quality score ${score.total} out of 100` : 'Not scored'}>
          <strong>{score?.total ?? '–'}</strong><span>{score ? 'out of 100' : 'not scored'}</span>
        </div>
        <div>
          <p>{when(call.started_at)}</p>
          <h1>{intentName(record?.customer_intent)}</h1>
          <p className="hero-about">{record?.call_summary ?? 'The record for this call was not written.'}</p>
          <p className="facts">{facts.join(' · ')}</p>
        </div>
      </header>

      {call.handoff && <HandoffCard handoff={call.handoff} />}

      {score && (
        <section className="block">
          <h2>Quality</h2>
          <div className="meters">
            {(['accuracy', 'policy'] as const).map((area) => (
              <div key={area}><span>{area === 'accuracy' ? 'Accuracy' : 'Policy'}</span><i><b style={{ width: `${score[area] * 2}%` }} /></i><span>{score[area]} of 50</span></div>
            ))}
          </div>
          {score.findings.map((f, i) => (
            <article className="finding" key={i}>
              <button onClick={() => showLine(f.entry_id)} title="Show in transcript">“{f.quote}”</button>
              <p><b>−{f.points} {f.area}.</b> {f.why}</p>
              <p>Better: {f.better}</p>
            </article>
          ))}
          {!score.findings.length && <p className="quiet">No line lost marks.</p>}
          {!score.reviewed_by_ai && <p className="quiet">The AI reviewer was unavailable, so only the fixed rules were checked.</p>}
        </section>
      )}

      <section className="block">
        <h2>Transcript</h2>
        <table className="transcript">
          <tbody>
            {call.transcript.map((e) => (
              <tr key={e.id} id={`line-${e.id}`} className={e.kind}>
                <td>{clock(e.at)}</td>
                <td>{e.kind === 'aria' ? 'Aria' : e.kind === 'customer' ? 'Customer' : e.kind === 'tool' ? 'Tool' : ''}</td>
                <td>{e.kind === 'tool' ? <ToolLine entry={e} />
                  : e.kind === 'aria' ? <Marked text={e.text} findings={score?.findings.filter((f) => f.entry_id === e.id) ?? []} /> : e.text}</td>
                <td>{e.kind === 'aria' && (e.interrupted ? 'interrupted' : e.latency ? seconds(e.latency.total) : '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {record && (
        <section className="block">
          <div className="block-head">
            <h2>Record</h2>
            <button className="text-button" onClick={() => navigator.clipboard.writeText(JSON.stringify(record, null, 2)).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy JSON'}</button>
          </div>
          <pre>{JSON.stringify(record, null, 2)}</pre>
        </section>
      )}
    </div>
  );
}
