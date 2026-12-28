import type { CallListItem } from '../../shared/types.ts';

export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

const INTENTS: Record<string, string> = {
  ORDER_STATUS: 'Order status', CANCEL_ORDER: 'Cancel an order', RETURN_REQUEST: 'Return request', DAMAGED_PRODUCT: 'Damaged product',
  POLICY_QUESTION: 'Policy question', SPEAK_TO_HUMAN: 'Asked for a person', OTHER: 'Something else', NONE: 'No answer',
};
export const intentName = (intent?: string) => (intent ? INTENTS[intent] ?? intent : 'Call');

export const when = (ts: number) => {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};

/** A manager should look at a call if it was not resolved, went to a person, or lost real marks. */
export const needsFollowUp = (c: CallListItem) =>
  c.record?.resolution_status === 'UNRESOLVED' || c.record?.resolution_status === 'ESCALATED' || (c.score !== null && c.score < 80);
