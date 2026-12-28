import type { TranscriptEntry } from '../../../shared/types.ts';

type Tool = Extract<TranscriptEntry, { kind: 'tool' }>;

const REFUSED: Record<string, string> = {
  NO_MATCH: 'ID and digits do not match', ORDER_ID_MISSING: 'order ID missing', PHONE_DIGITS_MISSING: 'phone digits missing',
  NOT_VERIFIED: 'caller not verified yet', NOT_CANCELLABLE: 'order is past Processing', NEEDS_CONFIRMATION: 'waiting for a clear yes',
  TOO_MANY_ATTEMPTS: 'too many wrong tries', NOT_FOUND: 'order not found', SYSTEM_ERROR: 'order system did not respond',
};

export function ToolLine({ entry }: { entry: Tool }) {
  const order = entry.args.order_id ? ` ${String(entry.args.order_id)}` : '';
  return (
    <span className="tool" data-ok={entry.ok}>
      <code>{entry.tool}</code>{order} · {entry.ok ? (entry.tool === 'transfer_to_human' ? 'handed over' : entry.result) : `refused, ${REFUSED[entry.result] ?? entry.result}`}
    </span>
  );
}
