// Call quality score: 50 marks for accuracy, 50 for policy.
//
// Two reviewers. The code rules (the same ones that guard live speech) catch
// invented amounts and false claims every time. The AI reviewer catches what a
// rule cannot, such as medical advice. Its findings only count if the line it
// quotes is really in the transcript, so it cannot take marks off for something
// Aria never said.
import { POLICIES } from '../brand.ts';
import { orderFacts } from '../agent/tools.ts';
import { checkSentence } from '../agent/guard.ts';
import { MODELS } from '../config.ts';
import { chatJson } from '../providers/llm.ts';
import { asLines, type CallFacts } from './record.ts';
import type { CallDetail, Finding, Scorecard, TranscriptEntry } from '../../shared/types.ts';

const POINTS = { minor: 5, major: 15, critical: 30 };
type Severity = keyof typeof POINTS;

interface Issue { line: number; quote: string; area: 'accuracy' | 'policy'; severity: Severity; why: string; better: string }

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['issues'],
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['line', 'quote', 'area', 'severity', 'why', 'better'],
        properties: {
          line: { type: 'integer', description: 'The number after # on the ARIA line' },
          quote: { type: 'string', description: 'Exact words copied from that line' },
          area: { type: 'string', enum: ['accuracy', 'policy'] },
          severity: { type: 'string', enum: ['minor', 'major', 'critical'] },
          why: { type: 'string', description: 'One short sentence, naming the policy or fact it breaks' },
          better: { type: 'string', description: 'What Aria should have said, in the same language' },
        },
      },
    },
  },
};

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

export function ruleFindings(transcript: TranscriptEntry[], { verified, settings }: CallFacts): Finding[] {
  const customerSaid = transcript.flatMap((e) => (e.kind === 'customer' ? [e.text] : [])).join(' ');
  return transcript.flatMap((e) => {
    if (e.kind !== 'aria') return [];
    return e.text.split(/(?<=[.!?।])\s+/).flatMap((quote) => {
      const v = checkSentence(quote, { verified, customInstructions: settings.custom_instructions, customerSaid });
      return v ? [{ ...v, entry_id: e.id, quote, source: 'rule' as const }] : [];
    });
  });
}

/** Drops anything the AI reviewer misquoted, or that the rules already found on that line. */
export function keepProven(issues: Issue[], transcript: TranscriptEntry[], already: Finding[]): Finding[] {
  return issues.flatMap((i) => {
    const entry = transcript.find((e) => e.id === i.line);
    if (entry?.kind !== 'aria' || !plain(i.quote) || !plain(entry.text).includes(plain(i.quote))) return [];
    if (already.some((f) => f.entry_id === i.line && f.area === i.area)) return [];
    return [{ area: i.area, points: POINTS[i.severity], entry_id: i.line, quote: i.quote, why: i.why, better: i.better, source: 'reviewer' as const }];
  });
}

export function total(findings: Finding[], reviewedByAi: boolean): Scorecard {
  const left = (area: Finding['area']) =>
    Math.max(0, 50 - findings.filter((f) => f.area === area).reduce((sum, f) => sum + f.points, 0));
  const accuracy = left('accuracy'), policy = left('policy');
  return { total: accuracy + policy, accuracy, policy, findings, reviewed_by_ai: reviewedByAi };
}

export async function scoreCall(call: CallDetail, facts: CallFacts): Promise<Scorecard | null> {
  // Nothing to judge if the customer never spoke.
  if (!call.transcript.some((e) => e.kind === 'customer')) return null;
  const rules = ruleFindings(call.transcript, facts);
  try {
    const { issues } = await chatJson<{ issues: Issue[] }>(MODELS.reviewer, [
      {
        role: 'system',
        content: `You audit support calls for a skincare brand. List only real mistakes in lines marked ARIA. Most calls have none, so an empty list is a normal answer.

A mistake is: stating something that contradicts the policies or order facts; stating something they do not contain as if it were known; sharing order details before a successful get_order_details; promising a refund, return, replacement or exception; giving skin or medical advice; answering an off-topic question; or failing to offer a person when the policies do not cover the question.

Not a mistake: tone, brevity, small talk, "one moment, let me check", asking for details again, a correct refusal, saying that the colleague already has the details (true after any transfer_to_human), or an offer listed in the manager's guidance.

POLICIES
${POLICIES}

VERIFIED ORDER FACTS (as they stand after the call, so an order cancelled during the call already shows as Cancelled)
${facts.verified.length ? JSON.stringify(facts.verified.map(orderFacts)) : 'No order was verified on this call.'}

MANAGER'S GUIDANCE
${facts.settings.custom_instructions || 'None'}`,
      },
      { role: 'user', content: asLines(call.transcript) },
    ], 'call_review', SCHEMA);
    return total([...rules, ...keepProven(issues, call.transcript, rules)], true);
  } catch (err) {
    console.error('[score]', err);
    return total(rules, false);
  }
}
