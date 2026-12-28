// The three tools Aria can use. Every rule that matters is enforced here,
// so it holds even if the model misunderstands or is talked into something.
import { RULES } from '../brand.ts';
import { cancelIfProcessing, findOrder } from '../db.ts';
import type { Handoff, HandoffReason, Order, ToolName } from '../../shared/types.ts';

/** What the tools need to know about the call so far. */
export interface CallContext {
  /** Orders whose ID and phone digits matched during this call. */
  verified: Map<string, Order>;
  failedChecks: number;
  /** The last thing Aria said, and the customer's answer to it. */
  lastAriaLine: string;
  lastCustomerLine: string;
  handoff: Handoff | null;
}

export const newContext = (): CallContext => ({
  verified: new Map(), failedChecks: 0, lastAriaLine: '', lastCustomerLine: '', handoff: null,
});

export interface ToolResult {
  ok: boolean;
  [key: string]: unknown;
}

const MAX_FAILED_CHECKS = 4;

export const TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'get_order_details',
      description:
        'Look up an order. Call this as soon as the customer has given BOTH the order ID and the last 4 digits of their phone number. Never fill in a value they did not say.',
      parameters: {
        type: 'object',
        properties: {
          order_id: { type: 'string', description: 'For example ORD-103' },
          phone_last4: { type: 'string', description: 'Exactly 4 digits, as the customer said them' },
        },
        required: ['order_id', 'phone_last4'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_order',
      description:
        'Cancel a verified order. Only works while the order is Processing, and only after you asked "shall I cancel ORD-xxx?" and the customer clearly said yes.',
      parameters: {
        type: 'object',
        properties: { order_id: { type: 'string' } },
        required: ['order_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'transfer_to_human',
      description:
        'Hand the call to a person. Use when a product arrived damaged or defective, the customer asks for a human, or the policies do not cover the question and the customer accepts being connected.',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            enum: ['DAMAGED_PRODUCT', 'CUSTOMER_REQUEST', 'NOT_COVERED_BY_POLICY', 'VERIFICATION_FAILED'],
          },
          summary: { type: 'string', description: 'One short English sentence with only what the customer told you, for example "The bottle arrived broken." Leave out order status, dates, verification and policy: those are added for you. Write "the customer", never he or she.' },
        },
        required: ['reason', 'summary'],
      },
    },
  },
];

const DIGIT_WORDS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  शून्य: '0', एक: '1', दो: '2', तीन: '3', चार: '4', पांच: '5', पाँच: '5', छह: '6', छः: '6', सात: '7', आठ: '8', नौ: '9',
};

/** "one zero three", "१०३" and "103" all become "103". */
export function digitsOf(value: unknown): string {
  return String(value ?? '')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[a-z]+|[\u0900-\u097F]+/gi, (w) => DIGIT_WORDS[w.toLowerCase()] ?? w)
    .replace(/\D/g, '');
}

function orderIdOf(value: unknown): string | null {
  const digits = digitsOf(value);
  return digits.length === 3 ? `ORD-${digits}` : null;
}

/** What the policies mean for this order today, worked out here so the model never does date maths. */
export function orderFacts(order: Order) {
  const days = order.delivered_days_ago;
  const delivered = order.status === 'Delivered' && days !== null;
  return {
    order_id: order.id,
    customer_name: order.customer,
    item: order.item,
    value: `₹${order.value}`,
    payment: order.payment,
    status: order.status,
    delivery_notes: order.notes,
    can_be_cancelled: order.status === 'Processing',
    return_window: !delivered ? 'not delivered yet' : days <= RULES.returnDays
      ? `open, ${RULES.returnDays - days} days left, only if unopened and unused`
      : `closed, it was delivered ${days} days ago and the limit is ${RULES.returnDays} days`,
    damage_report_window: !delivered ? 'not delivered yet' : days * 24 <= RULES.damageHours
      ? 'open, transfer to a human'
      : `closed, the limit is ${RULES.damageHours} hours after delivery. Say so honestly, then transfer to a human`,
  };
}

const YES =
  /\b(yes|yeah|yep|yup|sure|confirm|confirmed|correct|go ahead|please do|do it|haan|han|haa|ji|bilkul|kar ?do|kar ?dijiye|kar ?dijie|theek hai|thik hai)\b|(हाँ|हां|जी|बिल्कुल|बिलकुल|कर दो|कर दीजिए|कर दीजिये|ठीक है|यस|कन्फर्म|कंफर्म)/i;
const NOT_YES =
  /\b(no|nope|not|don'?t|do not|wait|stop|later|nahi|nahin|mat|ruko|maybe|actually|what|how|why|kya|kitna|kab)\b|(नहीं|नही|मत|रुको|रुकिए|शायद|क्या|कितना|कब|\?)/i;

export const isClearYes = (text: string) => YES.test(text) && !NOT_YES.test(text);

const CANCEL_WORD = /cancel|कैंसल|कैंसिल|कैन्सल|रद्द/i;

/** True only if Aria's last line asked about cancelling this very order and the customer agreed. */
export function cancellationConfirmed(orderId: string, ctx: CallContext): boolean {
  const line = ctx.lastAriaLine;
  const namedOrder = digitsOf(line.match(/ORD[-\s]?[\d\s]+/i)?.[0]) === digitsOf(orderId);
  const askedToCancel = line.split(/(?<=[.!।?])\s+/).some((s) => s.includes('?') && CANCEL_WORD.test(s));
  return namedOrder && askedToCancel && isClearYes(ctx.lastCustomerLine);
}

async function getOrderDetails(args: Record<string, unknown>, ctx: CallContext): Promise<ToolResult> {
  if (ctx.failedChecks >= MAX_FAILED_CHECKS) {
    return { ok: false, error: 'TOO_MANY_ATTEMPTS', next: 'Do not try again. Offer to connect the customer to a person.' };
  }
  const id = orderIdOf(args.order_id);
  const last4 = digitsOf(args.phone_last4);
  if (!id) return { ok: false, error: 'ORDER_ID_MISSING', next: 'Ask for the order ID. It looks like ORD and three digits.' };
  if (last4.length !== 4) return { ok: false, error: 'PHONE_DIGITS_MISSING', next: 'Ask for the last 4 digits of their phone number.' };

  const order = await findOrder(id);
  if (!order || order.phone_last4 !== last4) {
    ctx.failedChecks++;
    // The same answer for a wrong ID and wrong digits, so nobody can fish for valid order IDs.
    return { ok: false, error: 'NO_MATCH', next: `Say you could not find a match for ${id} with those digits, without saying which one is wrong. Ask them to repeat both.` };
  }
  ctx.verified.set(order.id, order);
  return { ok: true, ...orderFacts(order) };
}

async function cancelOrder(args: Record<string, unknown>, ctx: CallContext): Promise<ToolResult> {
  const id = orderIdOf(args.order_id);
  if (!id) return { ok: false, error: 'ORDER_ID_MISSING', next: 'Ask which order they want to cancel.' };
  if (!ctx.verified.has(id)) {
    return { ok: false, error: 'NOT_VERIFIED', next: 'Get the order ID and last 4 phone digits, then call get_order_details first.' };
  }
  const order = await findOrder(id);
  if (!order) return { ok: false, error: 'NOT_FOUND', next: 'Ask for the order ID again.' };
  if (order.status !== 'Processing') {
    return {
      ok: false, error: 'NOT_CANCELLABLE', status: order.status,
      next: order.status === 'Cancelled' ? 'Tell them it is already cancelled.'
        : order.status === 'Delivered' ? 'Explain it was already delivered, so it cannot be cancelled. A return may be possible.'
        : `Explain it is ${order.status}, so it cannot be cancelled, but they may refuse it at the door.`,
    };
  }
  if (!cancellationConfirmed(id, ctx)) {
    return { ok: false, error: 'NEEDS_CONFIRMATION', next: `Ask exactly one question that includes the words "cancel ${id}" and names the item (${order.item}). Then wait for a clear yes.` };
  }
  if (!(await cancelIfProcessing(id))) {
    return { ok: false, error: 'NOT_CANCELLABLE', next: 'The order moved on a moment ago and can no longer be cancelled. Apologise.' };
  }
  const updated = (await findOrder(id))!;
  ctx.verified.set(id, updated);
  return { ok: true, order_id: id, status: updated.status, next: 'Tell them it is cancelled. Do not promise a refund or a timeline.' };
}

const REASONS: HandoffReason[] = ['DAMAGED_PRODUCT', 'CUSTOMER_REQUEST', 'NOT_COVERED_BY_POLICY', 'VERIFICATION_FAILED'];

/** The model words the problem. Everything a colleague will rely on is written here, from the order. */
function handoffSummary(said: string, order: Order | null): string {
  const problem = (said.trim().slice(0, 300) || 'The customer asked to speak to a person').replace(/[^.!?]$/, '$&.');
  if (!order) return `${problem} No order was verified.`;
  const days = order.delivered_days_ago;
  const delivered = days === null ? '' : `, ${days * 24 <= RULES.damageHours ? 'within' : 'past'} the ${RULES.damageHours}-hour limit for reporting damage`;
  return `${problem} Phone digits matched. Order is ${order.status}${delivered}.`;
}

async function transferToHuman(args: Record<string, unknown>, ctx: CallContext): Promise<ToolResult> {
  const order = [...ctx.verified.values()].at(-1) ?? null;
  ctx.handoff = {
    customer: order?.customer ?? 'Not verified',
    order_id: order?.id ?? null,
    item: order?.item ?? null,
    reason: REASONS.includes(args.reason as HandoffReason) ? (args.reason as HandoffReason) : 'CUSTOMER_REQUEST',
    summary: handoffSummary(String(args.summary ?? ''), order),
  };
  return { ok: true, next: 'Say you are connecting them to a colleague who already has the details. One sentence. Do not ask anything else.' };
}

const TOOLS: Record<ToolName, (args: Record<string, unknown>, ctx: CallContext) => Promise<ToolResult>> = {
  get_order_details: getOrderDetails,
  cancel_order: cancelOrder,
  transfer_to_human: transferToHuman,
};

export const isToolName = (name: string): name is ToolName => name in TOOLS;

export async function runTool(name: string, args: Record<string, unknown>, ctx: CallContext): Promise<ToolResult> {
  if (!isToolName(name)) return { ok: false, error: 'UNKNOWN_TOOL', next: 'Use one of the listed tools.' };
  try {
    return await TOOLS[name](args, ctx);
  } catch (err) {
    console.error(`[tool] ${name} failed`, err);
    return { ok: false, error: 'SYSTEM_ERROR', next: 'Apologise, say the order system is not responding, and offer to connect them to a person.' };
  }
}
