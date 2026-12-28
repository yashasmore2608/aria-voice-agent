import type { Order } from '../../../shared/types.ts';
import { Product } from './icons.tsx';

export function OrdersCard({ orders, onReset }: { orders: Order[]; onReset(): void }) {
  return (
    <section className="card orders" aria-label="Test orders">
      <header className="card-head">
        <h2>Test orders</h2>
        <button className="text-button" onClick={onReset}>Reset demo data</button>
      </header>
      <ul>
        {orders.map((o) => (
          <li key={o.id} className="row" title={`${o.item}, ₹${o.value} ${o.payment}. ${o.notes}`}>
            <span className="cover small" data-order={o.id}><Product order={o.id} /></span>
            <span className="row-text">
              <b>{o.id} <span className="digits" aria-label={`phone ending ${o.phone_last4}`}>{o.phone_last4}</span></b>
              <span><em data-status={o.status}>{o.status}</em> · {o.customer}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
