import { beforeEach, describe, expect, it } from 'vitest';
import { cancellationConfirmed, digitsOf, isClearYes, newContext, runTool, type CallContext } from '../server/agent/tools.ts';
import { checkSentence } from '../server/agent/guard.ts';
import { detectLanguage, isInterruption, looksUnfinished } from '../server/call/language.ts';
import { SentenceSplitter, toSpeech } from '../server/call/speech.ts';
import { clean, DEFAULTS } from '../server/settings.ts';
import { findOrder, initDb, resetOrders } from '../server/db.ts';
import { SEED_ORDERS } from '../server/brand.ts';

let ctx: CallContext;
beforeEach(async () => { await initDb(); await resetOrders(); ctx = newContext(); });

const verify = (id: string, last4: string) => runTool('get_order_details', { order_id: id, phone_last4: last4 }, ctx);

describe('get_order_details', () => {
  it('returns nothing about the order unless ID and digits both match', async () => {
    const wrongDigits = await verify('ORD-101', '9999');
    const wrongId = await verify('ORD-999', '4321');
    expect(wrongDigits).toMatchObject({ ok: false, error: 'NO_MATCH' });
    expect(JSON.stringify(wrongDigits)).not.toMatch(/Priya|Serum|699/);
    expect(wrongId.error).toBe(wrongDigits.error);
    expect(ctx.verified.size).toBe(0);
  });
  it('accepts IDs and digits however they were spoken', async () => {
    expect((await verify('one zero three', 'एक एक सात सात')).ok).toBe(true);
    expect((await verify('ord 101', '4-3-2-1')).ok).toBe(true);
  });
  it('asks for missing values without counting them as failed attempts', async () => {
    expect((await verify('', '4321')).error).toBe('ORDER_ID_MISSING');
    expect((await verify('ORD-101', '43')).error).toBe('PHONE_DIGITS_MISSING');
    expect((await runTool('get_order_details', {}, ctx)).ok).toBe(false);
    expect(ctx.failedChecks).toBe(0);
  });
  it('stops digit guessing after four wrong tries, even with the right digits', async () => {
    for (let i = 0; i < 4; i++) await verify('ORD-101', `000${i}`);
    expect((await verify('ORD-101', '4321')).error).toBe('TOO_MANY_ATTEMPTS');
  });
  it('works out the policy windows in code', async () => {
    expect((await verify('ORD-102', '8890')).return_window).toMatch(/^closed/);
    expect((await verify('ORD-104', '5602')).return_window).toMatch(/^open, 4 days left/);
    expect((await verify('ORD-104', '5602')).damage_report_window).toMatch(/^closed/);
    expect((await verify('ORD-106', '2468')).damage_report_window).toMatch(/^open/);
  });
});

describe('cancel_order', () => {
  const ask = 'Shall I cancel ORD-103, the Green Tea Face Wash + Toner?';
  const cancel = (id = 'ORD-103') => runTool('cancel_order', { order_id: id }, ctx);

  it('refuses before verification', async () => {
    ctx.lastAriaLine = ask; ctx.lastCustomerLine = 'yes';
    expect((await cancel()).error).toBe('NOT_VERIFIED');
  });
  it('refuses until the customer has said yes to that exact order', async () => {
    await verify('ORD-103', '1177');
    ctx.lastAriaLine = 'What can I do for you?'; ctx.lastCustomerLine = 'yes cancel my order';
    expect((await cancel()).error).toBe('NEEDS_CONFIRMATION');
    ctx.lastAriaLine = 'Shall I cancel ORD-105?'; ctx.lastCustomerLine = 'yes';
    expect((await cancel()).error).toBe('NEEDS_CONFIRMATION');
    expect((await findOrder('ORD-103'))!.status).toBe('Processing');
  });
  it('cancels after a clear yes, and the next lookup shows it', async () => {
    await verify('ORD-103', '1177');
    ctx.lastAriaLine = ask; ctx.lastCustomerLine = 'हाँ, कर दीजिए';
    expect(await cancel()).toMatchObject({ ok: true, status: 'Cancelled' });
    ctx = newContext();
    expect((await verify('ORD-103', '1177')).status).toBe('Cancelled');
  });
  it('refuses every order that is not in Processing, whatever the model asks', async () => {
    for (const o of SEED_ORDERS.filter((o) => o.status !== 'Processing')) {
      await verify(o.id, o.phone_last4);
      ctx.lastAriaLine = `Shall I cancel ${o.id}?`; ctx.lastCustomerLine = 'yes';
      expect((await cancel(o.id)).error).toBe('NOT_CANCELLABLE');
      expect((await findOrder(o.id))!.status).toBe(o.status);
    }
  });
});

describe('a clear yes', () => {
  it.each(['yes', 'Yes please, go ahead', 'haan kar do', 'जी हाँ', 'ठीक है, कर दो'])('accepts %s', (t) => expect(isClearYes(t)).toBe(true));
  it.each(['no', 'yes, actually wait', 'नहीं', 'haan but mat karo', 'maybe', 'how much is it?', 'okay so what happens', 'the blue one'])('rejects %s', (t) => expect(isClearYes(t)).toBe(false));
  it('does not count a yes to a different question', () => {
    ctx.lastAriaLine = 'ORD-103 can be cancelled. Is your number ending in 1177?'; ctx.lastCustomerLine = 'yes';
    expect(cancellationConfirmed('ORD-103', ctx)).toBe(false);
  });
});

describe('transfer_to_human', () => {
  it('takes the customer from the verified order, not from the model', async () => {
    await verify('ORD-106', '2468');
    await runTool('transfer_to_human', { reason: 'DAMAGED_PRODUCT', summary: 'Bottle broken.', customer: 'Someone Else' }, ctx);
    expect(ctx.handoff).toMatchObject({ customer: 'Imran Khan', order_id: 'ORD-106', reason: 'DAMAGED_PRODUCT' });
  });
  it('still works for an unverified caller', async () => {
    await runTool('transfer_to_human', { reason: 'nonsense' }, ctx);
    expect(ctx.handoff).toMatchObject({ customer: 'Not verified', order_id: null, reason: 'CUSTOMER_REQUEST' });
  });
});

describe('guard', () => {
  const order = SEED_ORDERS[2];
  const facts = { verified: [order], customInstructions: '', customerSaid: '' };
  it.each([
    'Your refund has been approved.', "I've processed your refund already.", 'आपका refund process हो गया है।',
    'ORD-103 has been cancelled.', 'आपका order cancel हो गया है।', 'It will cost ₹1,999.', 'You get 20% off today!', 'Track it with BD-982103.',
    'मैं इसे check करके replacement की मदद करती हूँ।', "I'll arrange a replacement for you.", 'आपको refund मिल जाएगा।', 'Let me help you get a refund.',
  ])('blocks: %s', (s) => expect(checkSentence(s, facts)).not.toBeNull());
  it.each([
    'Your order of ₹850 is in Processing.', 'Shipping is ₹50 below ₹499.', "I can't say a refund has been approved.",
    'Once it has been cancelled, you will not receive it.', 'Shall I cancel ORD-103?', 'COD is available up to ₹2,500.',
    'It cannot be cancelled because it has shipped.', 'Your return request must be within 7 days.',
    'Damaged items can be reported within 48 hours, with photos, for a replacement.', 'I can connect you to a colleague who can help with a replacement.',
    'मैं replacement approve नहीं कर सकती।', 'I can explain the refund policy.', 'Let me get you the refund policy.',
  ])('allows: %s', (s) => expect(checkSentence(s, facts)).toBeNull());
  it('allows an offer only once the manager has added it', () => {
    const offer = 'You get 10% off orders above ₹999.';
    expect(checkSentence(offer, facts)).not.toBeNull();
    expect(checkSentence(offer, { ...facts, customInstructions: 'Offer: 10% off orders above ₹999' })).toBeNull();
  });
  it('allows "cancelled" once an order really is', () =>
    expect(checkSentence('ORD-103 has been cancelled.', { ...facts, verified: [{ ...order, status: 'Cancelled' }] })).toBeNull());
});

describe('language', () => {
  it.each([
    ['Where is my order please', 'English'], ['Do you have cash on delivery?', 'English'], ['What do I do about the main bottle', 'English'], ['मेरा सामान कब तक आएगा', 'Hindi'],
    ['मुझे अपना order cancel करना है please', 'Hinglish'], ['mera order abhi tak deliver nahi hua', 'Hinglish'],
  ] as const)('%s is %s', (t, l) => expect(detectLanguage(t, 'English')).toBe(l));
  it('keeps the current language for "okay" and bare numbers', () => {
    expect(detectLanguage('okay', 'Hindi')).toBe('Hindi');
    expect(detectLanguage('ORD-103', 'Hinglish')).toBe('Hinglish');
    expect(detectLanguage('Order ID ORD106 and digits 2468', 'Hinglish')).toBe('Hinglish');
  });
});

describe('interruptions', () => {
  const saying = 'Your order is out for delivery and should reach you by 6 PM today.';
  it.each(['', 'hmm', 'okay', 'haan ji', 'अच्छा ठीक है', 'out for delivery'])('ignores "%s"', (t) => expect(isInterruption(t, saying)).toBe(false));
  it.each(['wait', 'रुको', 'no I want to cancel it', 'मुझे कुछ और पूछना है'])('stops for "%s"', (t) => expect(isInterruption(t, saying)).toBe(true));
  it('waits when a sentence trails off', () => {
    expect(looksUnfinished('My order number is')).toBe(true);
    expect(looksUnfinished('My order number is 103')).toBe(false);
  });
  it.each(['I want to cancel my order', 'मुझे अपना order cancel करना है', 'I do not know my order number'])('does not wait after "%s"', (t) => {
    expect(looksUnfinished(t)).toBe(false);
  });
});

describe('speech', () => {
  it('spells out IDs and drops markdown', () => expect(toSpeech('**ORD-103** via BD-982103 🎉')).toBe('O R D 1 0 3 via B D 9 8 2 1 0 3'));
  it('splits streamed text into sentences in both scripts', () => {
    const s = new SentenceSplitter();
    expect(['It costs ', 'Rs. 50', '. The order ORD-10', '3. आपका order आ गया। और'].flatMap((d) => s.push(d)))
      .toEqual(['It costs Rs. 50.', 'The order ORD-103.', 'आपका order आ गया।']);
    expect(s.flush()).toEqual(['और']);
  });
  it('reads digits in any form', () => expect([digitsOf('१०३'), digitsOf('one oh three'), digitsOf(null)]).toEqual(['103', '103', '']));
});

it('settings from the browser are clamped, not trusted', () => {
  expect(clean({ speed: 99, tone: 'Rude', voice: 'x', language: 'French' }, DEFAULTS)).toEqual({ ...DEFAULTS, speed: 1.3 });
  expect(clean({ custom_instructions: 'x'.repeat(5000) }, DEFAULTS).custom_instructions).toHaveLength(600);
});
