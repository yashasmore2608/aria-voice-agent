import type { Handoff } from '../../../shared/types.ts';

const REASONS: Record<Handoff['reason'], string> = {
  DAMAGED_PRODUCT: 'Damaged product', CUSTOMER_REQUEST: 'Customer asked for a person',
  NOT_COVERED_BY_POLICY: 'Not covered by the policies', VERIFICATION_FAILED: 'Could not verify the caller',
};

export function HandoffCard({ handoff }: { handoff: Handoff }) {
  return (
    <section className="handoff" aria-label="Handed to a person">
      <h3>Handed to a person</h3>
      <dl>
        <div><dt>Customer</dt><dd>{handoff.customer}</dd></div>
        <div><dt>Order</dt><dd>{handoff.order_id ? `${handoff.order_id}, ${handoff.item}` : 'None verified'}</dd></div>
        <div><dt>Reason</dt><dd>{REASONS[handoff.reason]}</dd></div>
        <div className="wide"><dt>Summary</dt><dd>{handoff.summary}</dd></div>
      </dl>
    </section>
  );
}
