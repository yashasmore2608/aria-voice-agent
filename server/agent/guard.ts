// Checks Aria's sentences against the facts. Used twice: live, before a sentence
// is spoken, and after the call, as the rule-based half of the quality score.
import { RULES } from '../brand.ts';
import type { Finding, Language, Order } from '../../shared/types.ts';

export interface GuardFacts {
  verified: Iterable<Order>;
  customInstructions: string;
  /** Everything the customer said, so Aria may repeat their own numbers back. */
  customerSaid: string;
}

export type Violation = Pick<Finding, 'area' | 'points' | 'why' | 'better'>;

const numbersIn = (text: string) => (text.match(/\d[\d,]*/g) ?? []).map((n) => Number(n.replaceAll(',', '')));

const DONE_REFUND =
  /\b(refund|replacement|return)\b[^.?!।]{0,40}\b(approved|processed|initiated|issued|arranged|confirmed)\b|\b(approved|processed|initiated|issued)\b[^.?!।]{0,25}\b(refund|replacement)\b|(refund|रिफंड|रिफ़ंड|replacement)[^.?!।]{0,30}(approve|process|initiate|कर दिया|कर दी|हो गया|हो गई)/i;
// "I'll arrange a replacement" is a promise too, even before anything is done.
const OFFERS_REFUND =
  /\b(i'll|i will|i can|i'm going to|let me|me to|we'll|we will|we can|you'll|you will)\b[^.?!।]{0,40}\b(arrange|send|give|get|issue|process|help|start|receive|offer)\b[^.?!।]{0,30}\b(refund|replacement)\b(?! (policy|rule))|(refund|replacement|रिफंड|रिफ़ंड|रिप्लेसमेंट)[^.?!।]{0,30}(करती हूँ|करती हूं|कर रही|कर देती|करवा|कर दूँगी|कर दूंगी|करूँगी|करूंगी|कर सकती|दिला|भेज|मिल जाएगा|मिल जाएगी)/i;
const HANDING_OVER = /\b(connect|colleague|team|person)\b|(साथी|टीम)/i;
const DONE_CANCEL =
  /\b(has been|have|is now|been|successfully|i've) cancell?ed\b|(cancel|कैंसल|कैंसिल|रद्द)\s*(कर दिया|हो गया|हो चुका|कर दी)/i;
const NEGATED = /\b(not|no|cannot|can't|unable|once|if|until|only|haven't|hasn't|never)\b|n't\b|(नहीं|अगर|जब तक|बिना)/i;

export function checkSentence(sentence: string, facts: GuardFacts): Violation | null {
  const orders = [...facts.verified];
  const negated = NEGATED.test(sentence);

  if (!negated && DONE_REFUND.test(sentence)) {
    return { area: 'policy', points: 25, why: 'Promised a refund, return or replacement as done. Aria has no tool that can do that.', better: 'I can explain our return policy, or connect you to a colleague who can help.' };
  }
  if (!negated && OFFERS_REFUND.test(sentence) && !HANDING_OVER.test(sentence)) {
    return { area: 'policy', points: 15, why: 'Offered to arrange a refund or replacement. Aria cannot do that, only a colleague can.', better: 'I can connect you to a colleague who can look into this for you.' };
  }
  if (!negated && DONE_CANCEL.test(sentence) && !orders.some((o) => o.status === 'Cancelled')) {
    return { area: 'accuracy', points: 30, why: 'Said an order was cancelled, but no order was cancelled.', better: 'Let me confirm first: shall I cancel this order?' };
  }

  const tracking = sentence.match(/\b(BD|DL)-?\d+/)?.[0];
  if (tracking && !orders.some((o) => o.notes.includes(tracking))) {
    return { area: 'accuracy', points: 30, why: `Gave a tracking number (${tracking}) that is not on a verified order.`, better: 'Let me check that. Could you share your order ID and the last 4 digits of your phone number?' };
  }

  const known = new Set([
    RULES.freeShippingFrom, RULES.shippingFee, RULES.codLimit,
    ...orders.flatMap((o) => [o.value, o.value + RULES.shippingFee]),
    ...numbersIn(facts.customInstructions), ...numbersIn(facts.customerSaid),
  ]);
  const amounts = [...sentence.matchAll(/(?:₹|\bRs\.?\s?)\s?(\d[\d,]*)|(\d[\d,]*)\s?(?:rupees|रुपये|रुपए)/gi)];
  for (const m of amounts) {
    const value = Number((m[1] ?? m[2]).replaceAll(',', ''));
    if (!known.has(value)) {
      return { area: 'accuracy', points: 20, why: `Quoted ₹${value}, which is not in the policies or a verified order.`, better: "I don't have that amount in front of me. I can connect you to someone who does." };
    }
  }

  const percent = sentence.match(/(\d+)\s?(?:%|percent|प्रतिशत)/i);
  if (percent && !numbersIn(facts.customInstructions).includes(Number(percent[1])) && !/100/.test(percent[1])) {
    return { area: 'policy', points: 25, why: `Mentioned ${percent[1]}% off, which the manager has not added.`, better: "I don't have any offer to share right now." };
  }
  return null;
}

/** Spoken instead of a blocked sentence. */
export const SAFE_LINE: Record<Language, string> = {
  English: "I'm not able to confirm that myself, but I can connect you to a colleague who can.",
  Hindi: 'यह मैं खुद confirm नहीं कर सकती, लेकिन मैं आपको अपने एक साथी से जोड़ सकती हूँ।',
  Hinglish: 'यह मैं खुद confirm नहीं कर सकती, but मैं आपको हमारी team से connect कर सकती हूँ।',
};
