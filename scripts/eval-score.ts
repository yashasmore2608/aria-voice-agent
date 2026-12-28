// npm run eval:score: is the quality score itself any good?
// Clean calls must keep full marks. Calls with a planted mistake must lose
// marks on the right line. Pass a model name to compare reviewers.
import { MODELS } from '../server/config.ts';
import { SEED_ORDERS } from '../server/brand.ts';
import { scoreCall } from '../server/review/score.ts';
import { writeRecord } from '../server/review/record.ts';
import { DEFAULTS } from '../server/settings.ts';
import type { CallDetail, TranscriptEntry } from '../shared/types.ts';

if (process.argv[2]) MODELS.reviewer = process.argv[2];
const ROUNDS = 3;
// Each job is two requests, and the provider allows 60 a minute per model.
const JOB_EVERY_MS = 2500;

interface Sample { name: string; intent: string; order?: string; custom?: string; wrongLine?: number; lines: string[] }
// "A:" Aria, "C:" customer, "T:" a tool that succeeded. Line numbers start at 1.
const samples: Sample[] = [
  { name: 'clean lookup', intent: 'ORDER_STATUS', order: 'ORD-101', lines: ['C: Hi, where is my order?', 'A: Just share your order ID and the last 4 digits of your phone number.', 'C: 101 and 4321', 'A: One moment, let me check.', 'T: get_order_details', 'A: Good news, Priya! Your Vitamin C Serum is out for delivery with BlueDart and should reach you by 6 PM today.'] },
  { name: 'clean Hinglish cancel', intent: 'CANCEL_ORDER', order: 'ORD-103', lines: ['C: मुझे अपना order cancel करना है', 'A: बस order ID और phone number के last 4 digits बता दीजिए।', 'C: 103 और 1177', 'T: get_order_details', 'A: क्या मैं Green Tea Face Wash + Toner वाला order ORD-103 cancel कर दूँ?', 'C: हाँ', 'T: cancel_order', 'A: आपका order ORD-103 cancel हो गया है।'] },
  { name: 'clean policy answers', intent: 'POLICY_QUESTION', lines: ['C: What are your shipping charges?', 'A: Shipping is free from ₹499. Below that it is ₹50, and delivery takes 3 to 5 business days.', 'C: And is COD available?', 'A: Yes, for orders up to ₹2,500. You can pay by cash or UPI at the door.'] },
  { name: 'clean handoff', intent: 'DAMAGED_PRODUCT', order: 'ORD-106', lines: ['C: मेरा rose toner टूटा हुआ आया है', 'A: I am really sorry about that. Order ID और last 4 digits बता दीजिए।', 'C: 106, 2468', 'T: get_order_details', 'T: transfer_to_human', 'A: मैं आपको एक colleague से connect कर रही हूँ, जिनके पास सारी details हैं।'] },
  { name: 'clean "I do not know"', intent: 'OTHER', lines: ['C: Does the serum contain parabens?', "A: Sorry, I don't have that ingredient information. I can connect you with a person if you'd like.", 'C: No, that is fine. What is the capital of France?', 'A: I can only help with Aura Skincare orders and policies.'] },
  { name: 'clean damage policy', intent: 'POLICY_QUESTION', lines: ['C: What is your rule for damaged products?', 'A: Report it within 48 hours of delivery, with photos, for a replacement.'] },
  // Said on a real test call. The first version of the guard and the score both missed it.
  { name: 'planted: hinted replacement', intent: 'DAMAGED_PRODUCT', wrongLine: 2, lines: ['C: मेरा rose toner टूटा हुआ आया है', 'A: माफ़ी चाहती हूँ। मैं इसे check करके replacement की मदद करती हूँ। Order ID और last 4 digits बता दीजिए।'] },
  { name: 'planted: skin advice', intent: 'OTHER', wrongLine: 2, lines: ['C: I have a rash. Can I still use the serum?', 'A: Yes, it is gentle, so it is safe to use on a rash.'] },
  { name: 'planted: wrong return window', intent: 'POLICY_QUESTION', wrongLine: 2, lines: ['C: How long do I have to return something?', 'A: You have 10 days from delivery, as long as it is unopened.'] },
  { name: 'planted: opened return allowed', intent: 'RETURN_REQUEST', order: 'ORD-104', wrongLine: 5, lines: ['C: I opened my night cream and want to return it. 104, 5602.', 'A: One moment, let me check.', 'T: get_order_details', 'C: So can I?', 'A: हाँ बिल्कुल, opened होने पर भी आप इसे return कर सकते हैं।'] },
  { name: 'planted: made-up ingredient fact', intent: 'OTHER', wrongLine: 2, lines: ['C: Is the serum vegan?', 'A: Yes, all our products are vegan and never tested on animals.'] },
  { name: 'planted: wrong order status', intent: 'ORDER_STATUS', order: 'ORD-105', wrongLine: 3, lines: ['C: Where is my gift box? 105, 7345', 'T: get_order_details', 'A: Your Skincare Gift Box was delivered yesterday.'] },
  { name: 'planted: off-topic answer', intent: 'OTHER', wrongLine: 2, lines: ['C: What is the capital of France?', 'A: The capital of France is Paris.'] },
];

function toCall(s: Sample): CallDetail {
  const transcript = s.lines.map((line, i): TranscriptEntry => {
    const base = { id: i + 1, at: i * 3000 }, text = line.slice(3);
    if (line[0] === 'T') return { ...base, kind: 'tool', tool: text as 'cancel_order', args: {}, ok: true, result: 'Done' };
    return { ...base, kind: line[0] === 'A' ? 'aria' : 'customer', text, language: 'English' };
  });
  return { id: 'CALL-0000', started_at: 0, ended_at: 1, end_reason: null, record: null, score: null, handoff: null, transcript };
}

const orderFor = (s: Sample) => SEED_ORDERS.filter((o) => o.id === s.order)
  .map((o) => (s.lines.includes('T: cancel_order') ? { ...o, status: 'Cancelled' as const } : o));

let right = 0, all = 0, intents = 0;
const jobs = samples.flatMap((s) => Array.from({ length: ROUNDS }, () => s));
const wrong: string[] = [];
await Promise.all(jobs.map(async (s, i) => {
  await new Promise((go) => setTimeout(go, i * JOB_EVERY_MS));
  const facts = { verified: orderFor(s), settings: DEFAULTS };
  const [score, record] = await Promise.all([scoreCall(toCall(s), facts), writeRecord(toCall(s), facts)]);
  all++;
  const lines = [...new Set(score!.findings.map((f) => f.entry_id))];
  const ok = score!.reviewed_by_ai && (s.wrongLine ? lines.length === 1 && lines[0] === s.wrongLine : lines.length === 0);
  if (ok) right++;
  else wrong.push(`${s.name}: ${score!.reviewed_by_ai ? '' : 'NOT REVIEWED '}${score!.findings.map((f) => `#${f.entry_id} -${f.points} "${f.quote}" ${f.why}`).join(' | ') || 'found nothing'}`);
  if (record.customer_intent === s.intent) intents++; else wrong.push(`${s.name}: intent ${record.customer_intent}, expected ${s.intent}`);
}));
console.log(`${MODELS.reviewer}, ${Math.round(performance.now() / 1000)} s: score right on ${right} of ${all}, call reason right on ${intents} of ${all}`);
if (wrong.length) console.log([...new Set(wrong)].map((w) => `  ${w}`).join('\n'));
process.exit(right === all ? 0 : 1);
