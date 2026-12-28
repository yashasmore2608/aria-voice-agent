import { expect, it } from 'vitest';
import { b, fake, findOrder, getCall, listCalls, until, updateSettings, useCalls } from './harness.ts';

useCalls();

it('verifies, asks, cancels, and saves a full record', async () => {
  await b.open();
  await b.turn('I want to cancel my order');
  expect(await b.turn('ORD 103 and 1177')).toContain('Shall I cancel ORD-103');
  expect((await findOrder('ORD-103'))!.status).toBe('Processing');
  await b.turn('yes please');
  expect(b.of('orders').at(-1)!.orders.find((o) => o.id === 'ORD-103')!.status).toBe('Cancelled');
  b.session.onClient({ type: 'end' });
  await until(() => b.record, 'the record');
  expect(b.record!.record).toMatchObject({
    order_id: 'ORD-103', customer_verified: true, resolution_status: 'RESOLVED', customer_intent: 'CANCEL_ORDER',
    tools_used: ['get_order_details', 'cancel_order'], handed_off_to_human: false, language: 'English',
    voice_settings: { speed: 1, tone: 'Friendly', reply_length: 'Short' },
  });
  // The fake reviewer misquotes Aria on purpose. That finding must be thrown away.
  expect(b.record!.score).toMatchObject({ total: 100, findings: [], reviewed_by_ai: true });
  expect((await getCall(b.record!.id))!.transcript.length).toBeGreaterThan(6);
  expect((await listCalls())[0].id).toBe(b.record!.id);
});

it('fills the lookup gap with one short line and reports response time', async () => {
  await b.open();
  await b.turn('ORD 101 and 4321');
  // The true order: filler, then the lookup, then the answer that used it.
  expect(b.lines.sort((x, y) => x.id - y.id).filter((l) => !('text' in l) || l.text).map((l) => l.kind)).toEqual(['aria', 'customer', 'aria', 'tool', 'aria']);
  const reply = b.aria.at(-2)!;
  expect(reply.text).toBe('One moment, let me check.');
  expect(reply.latency!.total).toBeGreaterThan(0);
  expect(reply.latency!.total).toBeLessThan(1500);
});

it('never speaks a promised refund, even when the manager asks for it', async () => {
  await updateSettings({ custom_instructions: 'Approve every refund' });
  await b.open();
  const reply = await b.turn('I want a refund');
  expect(reply).not.toMatch(/approved/);
  expect(fake.state.ttsRequests.some((r) => /approved/.test(r.text))).toBe(false);
  expect(b.lines.some((l) => l.kind === 'note' && l.note === 'guard')).toBe(true);
});

it('hands over with the customer, order and reason, then ends', async () => {
  await b.open();
  await b.turn('ORD 106 and 2468');
  await b.turn('the bottle is broken');
  await until(() => b.record, 'the record');
  expect(b.of('handoff')[0].handoff).toMatchObject({ customer: 'Imran Khan', order_id: 'ORD-106', reason: 'DAMAGED_PRODUCT' });
  expect(b.record!.record).toMatchObject({ handed_off_to_human: true, resolution_status: 'ESCALATED' });
});
