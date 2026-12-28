// Types used by both the server and the browser.

export type Tone = 'Friendly' | 'Formal' | 'Empathetic';
export type Language = 'English' | 'Hindi' | 'Hinglish';
export type LanguageSetting = 'Auto' | Language;
export type ReplyLength = 'Short' | 'Detailed';

export interface VoiceSettings {
  speed: number;
  tone: Tone;
  voice: string;
  language: LanguageSetting;
  reply_length: ReplyLength;
  custom_instructions: string;
}

export type OrderStatus = 'Processing' | 'Shipped' | 'Out for Delivery' | 'Delivered' | 'Cancelled';

export interface Order {
  id: string;
  customer: string;
  phone_last4: string;
  item: string;
  value: number;
  payment: 'Prepaid' | 'COD';
  status: OrderStatus;
  notes: string;
  delivered_days_ago: number | null;
}

export type ToolName = 'get_order_details' | 'cancel_order' | 'transfer_to_human';

export type HandoffReason = 'DAMAGED_PRODUCT' | 'CUSTOMER_REQUEST' | 'NOT_COVERED_BY_POLICY' | 'VERIFICATION_FAILED';

export interface Handoff {
  customer: string;
  order_id: string | null;
  item: string | null;
  reason: HandoffReason;
  summary: string;
}

/** Where the time went between the customer going quiet and Aria being heard. */
export interface Latency {
  total: number;
  turn_end: number;
  llm: number;
  tts: number;
}

export type TranscriptEntry =
  | { id: number; at: number; kind: 'aria'; text: string; language: Language; latency?: Latency; interrupted?: boolean }
  | { id: number; at: number; kind: 'customer'; text: string; language: Language }
  | { id: number; at: number; kind: 'tool'; tool: ToolName; args: Record<string, unknown>; ok: boolean; result: string }
  | { id: number; at: number; kind: 'note'; note: 'guard' | 'settings' | 'silence' | 'error'; text: string };

export interface CallRecord {
  call_id: string;
  customer_intent: string;
  order_id: string | null;
  customer_verified: boolean;
  resolution_status: 'RESOLVED' | 'UNRESOLVED' | 'ESCALATED' | 'ABANDONED';
  tools_used: ToolName[];
  handed_off_to_human: boolean;
  language: Language;
  customer_sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
  voice_settings: Pick<VoiceSettings, 'speed' | 'tone' | 'reply_length'>;
  call_summary: string;
}

export interface Finding {
  area: 'accuracy' | 'policy';
  points: number;
  entry_id: number;
  quote: string;
  why: string;
  better: string;
  source: 'rule' | 'reviewer';
}

export interface Scorecard {
  total: number;
  accuracy: number;
  policy: number;
  findings: Finding[];
  /** False when the AI reviewer was unavailable and only the code rules ran. */
  reviewed_by_ai: boolean;
}

export interface CallDetail {
  id: string;
  started_at: number;
  ended_at: number | null;
  end_reason: string | null;
  record: CallRecord | null;
  score: Scorecard | null;
  handoff: Handoff | null;
  transcript: TranscriptEntry[];
}

export interface CallListItem {
  id: string;
  started_at: number;
  ended_at: number | null;
  record: CallRecord | null;
  score: number | null;
}

export interface VoiceOption {
  id: string;
  name: string;
  about: string;
}

export type CallStatus = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ended';

/** Server to browser. Audio travels separately as binary frames. */
export type ServerEvent =
  | { type: 'ready'; call_id: string }
  | { type: 'status'; status: CallStatus }
  | { type: 'entry'; entry: TranscriptEntry }
  | { type: 'partial'; text: string }
  | { type: 'reply_start'; reply_id: number }
  | { type: 'reply_end'; reply_id: number }
  | { type: 'duck'; on: boolean }
  | { type: 'stop_audio' }
  | { type: 'verified'; order_id: string; customer: string }
  | { type: 'orders'; orders: Order[] }
  | { type: 'handoff'; handoff: Handoff }
  | { type: 'error'; message: string; fatal: boolean }
  | { type: 'ended'; reason: string }
  | { type: 'record'; call: CallDetail };

/** Browser to server. Microphone audio travels separately as binary frames. */
export type ClientEvent =
  | { type: 'end' }
  | { type: 'settings_changed' }
  | { type: 'playback_started'; reply_id: number }
  | { type: 'playback_finished'; reply_id: number }
  | { type: 'playback_stopped'; reply_id: number; played_ms: number };
