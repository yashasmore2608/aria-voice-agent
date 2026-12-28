// Everything specific to Aura Skincare. Source: Section 5 of the brief.
import type { Order } from '../shared/types.ts';

export const BRAND = 'Aura Skincare';

export const RULES = {
  freeShippingFrom: 499,
  shippingFee: 50,
  returnDays: 7,
  damageHours: 48,
  codLimit: 2500,
};

export const POLICIES = `
- Shipping: free on orders of ₹${RULES.freeShippingFrom} and above. Below ₹${RULES.freeShippingFrom}, shipping is ₹${RULES.shippingFee}. Delivery takes 3 to 5 business days.
- Returns: accepted within ${RULES.returnDays} days of delivery, only for unopened, unused items in original packaging. An opened or used item cannot be returned.
- Damaged or defective items: must be reported within ${RULES.damageHours} hours of delivery, with photos, for a replacement.
- Cancellation: allowed only while the order is in Processing. Once it is Shipped or Out for Delivery it cannot be cancelled, but the customer may refuse it at the door.
- Cash on Delivery (COD): available for orders up to ₹${RULES.codLimit}. Pay by cash or UPI at the door.
- Discounts: only mention an offer if it appears in the manager's extra guidance. Otherwise there is no offer to share.
- Skin and health questions: never give medical advice. Suggest speaking to a doctor.`.trim();

// Dates in the brief are relative ("delivered 3 days ago"), so they are stored
// as a day count. The mock orders therefore never go stale during evaluation.
export const SEED_ORDERS: Order[] = [
  { id: 'ORD-101', customer: 'Priya Sharma', phone_last4: '4321', item: 'Vitamin C Serum (30ml)', value: 699, payment: 'Prepaid', status: 'Out for Delivery', notes: 'BlueDart BD-982103. Expected by 6 PM today.', delivered_days_ago: null },
  { id: 'ORD-102', customer: 'Rahul Verma', phone_last4: '8890', item: 'Hydrating Sunscreen SPF 50', value: 499, payment: 'Prepaid', status: 'Delivered', notes: 'Delhivery DL-441029. Delivered 14 days ago.', delivered_days_ago: 14 },
  { id: 'ORD-103', customer: 'Ananya Patel', phone_last4: '1177', item: 'Green Tea Face Wash + Toner', value: 850, payment: 'COD', status: 'Processing', notes: 'Ordered 3 hours ago.', delivered_days_ago: null },
  { id: 'ORD-104', customer: 'Karan Mehta', phone_last4: '5602', item: 'Night Repair Cream', value: 1250, payment: 'Prepaid', status: 'Delivered', notes: 'BlueDart BD-982377. Delivered 3 days ago.', delivered_days_ago: 3 },
  { id: 'ORD-105', customer: 'Sneha Iyer', phone_last4: '7345', item: 'Skincare Gift Box', value: 2799, payment: 'Prepaid', status: 'Shipped', notes: 'Delhivery DL-441506. Expected in 2 days.', delivered_days_ago: null },
  { id: 'ORD-106', customer: 'Imran Khan', phone_last4: '2468', item: 'Rose Toner (glass bottle)', value: 450, payment: 'COD', status: 'Delivered', notes: 'BlueDart BD-982410. Delivered yesterday.', delivered_days_ago: 1 },
];
