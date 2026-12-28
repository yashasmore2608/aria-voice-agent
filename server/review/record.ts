// The structured call record. Anything the code already knows is filled in by
// code. The model only writes the four fields that need reading comprehension.
import { MODELS } from '../config.ts';
import { chatJson } from '../providers/llm.ts';
import type { CallDetail, CallRecord, Language, Order, ToolName, TranscriptEntry, VoiceSettings } from '../../shared/types.ts';

export interface CallFacts { verified: Order[]; settings: VoiceSettings }

const INTENTS = ['ORDER_STATUS', 'CANCEL_ORDER', 'RETURN_REQUEST', 'DAMAGED_PRODUCT', 'POLICY_QUESTION', 'SPEAK_TO_HUMAN', 'OTHER', 'NONE'];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['call_summary', 'customer_intent', 'resolution_status', 'customer_sentiment'],
  properties: {
    // First, so the model works out what happened before it picks a label.
    call_summary: { type: 'string', description: 'One or two short plain English sentences: what the customer wanted and what happened.' },
    customer_intent: { type: 'string', enum: INTENTS },
    resolution_status: { type: 'string', enum: ['RESOLVED', 'UNRESOLVED'] },
    customer_sentiment: { type: 'string', enum: ['POSITIVE', 'NEUTRAL', 'NEGATIVE'] },
  },
};
type Written = Pick<CallRecord, 'customer_intent' | 'customer_sentiment' | 'call_summary'> & { resolution_status: 'RESOLVED' | 'UNRESOLVED' };

/** The transcript as numbered lines. The reviewer refers to these numbers. */
export const asLines = (transcript: TranscriptEntry[]) =>
  transcript.flatMap((e) => {
    if (e.kind === 'aria') return [`#${e.id} ARIA: ${e.text}${e.interrupted ? ' [interrupted]' : ''}`];
    if (e.kind === 'customer') return [`#${e.id} CUSTOMER: ${e.text}`];
    if (e.kind === 'tool') return [`#${e.id} TOOL ${e.tool} -> ${e.ok ? 'ok' : 'refused'}: ${e.result}`];
    return [];
  }).join('\n');

function mainLanguage(call: CallDetail): Language {
  const count: Record<Language, number> = { English: 0, Hindi: 0, Hinglish: 0 };
  for (const e of call.transcript) if (e.kind === 'customer') count[e.language] += 1;
  return (Object.keys(count) as Language[]).reduce((a, b) => (count[b] > count[a] ? b : a));
}

/** Used when the model cannot be reached, so a call is never left without a record. */
function fromTools(tools: ToolName[], done: ToolName[]): Written {
  const intent = tools.includes('cancel_order') ? 'CANCEL_ORDER' : tools.includes('transfer_to_human') ? 'SPEAK_TO_HUMAN'
    : tools.includes('get_order_details') ? 'ORDER_STATUS' : 'OTHER';
  return {
    customer_intent: intent, customer_sentiment: 'NEUTRAL',
    resolution_status: done.length ? 'RESOLVED' : 'UNRESOLVED',
    call_summary: `Written without AI. Tools that succeeded: ${done.join(', ') || 'none'}.`,
  };
}

export async function writeRecord(call: CallDetail, { verified, settings }: CallFacts): Promise<CallRecord> {
  const toolEntries = call.transcript.filter((e) => e.kind === 'tool');
  const tools = [...new Set(toolEntries.map((e) => e.tool))];
  const customerSpoke = call.transcript.some((e) => e.kind === 'customer');

  let written: Written;
  if (!customerSpoke) {
    written = { customer_intent: 'NONE', customer_sentiment: 'NEUTRAL', resolution_status: 'UNRESOLVED', call_summary: 'The customer did not say anything.' };
  } else {
    try {
      written = await chatJson<Written>(MODELS.reviewer, [
        { role: 'system', content: `You write call records for a support manager. Use only what is in the transcript. RESOLVED means the customer got a correct answer or the action they asked for, including a clear and correct "no".

customer_intent is the main reason the customer called:
ORDER_STATUS: where an order is or when it arrives. CANCEL_ORDER: they asked to cancel. RETURN_REQUEST: they want to send an item back.
DAMAGED_PRODUCT: an item arrived broken or faulty. POLICY_QUESTION: shipping cost, delivery time, COD, offers or return rules in general.
SPEAK_TO_HUMAN: only if the customer themselves asked for a person. OTHER: anything else.` },
        { role: 'user', content: asLines(call.transcript) },
      ], 'call_record', SCHEMA);
    } catch (err) {
      console.error('[record]', err);
      written = fromTools(tools, [...new Set(toolEntries.filter((e) => e.ok).map((e) => e.tool))]);
    }
  }

  return {
    call_id: call.id,
    customer_intent: written.customer_intent,
    order_id: verified.at(-1)?.id ?? null,
    customer_verified: verified.length > 0,
    resolution_status: call.handoff ? 'ESCALATED' : customerSpoke ? written.resolution_status : 'ABANDONED',
    tools_used: tools,
    handed_off_to_human: call.handoff !== null,
    language: mainLanguage(call),
    customer_sentiment: written.customer_sentiment,
    voice_settings: { speed: settings.speed, tone: settings.tone, reply_length: settings.reply_length },
    call_summary: written.call_summary,
  };
}
