import { expect, it } from 'vitest';
import { b, fake, until, useCalls } from './harness.ts';

useCalls();

it('moves to the second model when the first is overloaded', async () => {
  await b.open();
  fake.state.failLlm = 1;
  await b.turn('hello I need help');
  expect(fake.state.llmRequests.map((r) => r.model)).toEqual(['sarvam-105b-conversations', 'gemma4']);
  expect(b.of('error')).toHaveLength(0);
});

it('says so on screen when a provider is down, instead of hanging', async () => {
  await b.open();
  fake.state.failLlm = 4;
  await fake.say('hello I need help', 4);
  await until(() => b.of('error').length, 'an error message');
  expect(b.of('error')[0]).toMatchObject({ fatal: false, message: expect.stringContaining('not responding') });
  await until(() => b.status === 'listening' && b.aria.at(-1)!.text.includes('once more'), 'the apology');
  await fake.say('hello I need help', 4);
  await until(() => b.of('error').at(-1)!.fatal, 'a fatal error the second time');
  expect(b.of('ended')[0].reason).toBe('error');
});

it('ends with a clear message when the key is rejected', async () => {
  await b.open();
  fake.dropStt(1003);
  await until(() => b.of('error').length, 'an error message');
  expect(b.of('error')[0]).toMatchObject({ fatal: true, message: expect.stringContaining('key is invalid') });
});

it('waits and asks again when the reviewer is busy after the call', async () => {
  await b.open();
  await b.turn('hello I need help');
  fake.state.failLlm = 2; // the record and the score each fail once
  await b.session.finish('customer_ended');
  expect(b.record!.record!.call_summary).toBe('Written by the fake model.');
  expect(b.record!.score!.reviewed_by_ai).toBe(true);
});
