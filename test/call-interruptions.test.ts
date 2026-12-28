import { expect, it } from 'vitest';
import { b, fake, findOrder, until, useCalls, wait } from './harness.ts';

useCalls();

it('keeps talking through noise and "hmm", and stops for real words', async () => {
  await b.open();
  b.speedUp = 1;
  void fake.say('give me the long answer', 4);
  await until(() => b.status === 'speaking', 'Aria to speak');
  await fake.noise();
  await fake.say('hmm okay', 4);
  expect(b.of('duck').map((d) => d.on)).toContain(true);
  expect(b.of('stop_audio')).toHaveLength(0);
  expect(b.status).toBe('speaking');
  await wait(1500);
  void fake.say('wait I have another question', 10);
  await until(() => b.of('stop_audio').length, 'Aria to stop');
  const cut = b.aria.find((l) => l.interrupted)!;
  expect(cut.text).toMatch(/…$/);
  expect(cut.text).not.toContain('number 6');
});

it('remembers only what was heard, so an unheard question cannot be confirmed', async () => {
  await b.open();
  await b.turn('I want to cancel my order');
  b.speedUp = 1;
  void fake.say('ORD 103 and 1177', 4);
  await until(() => b.status === 'speaking', 'Aria to speak');
  await fake.say('yes yes stop cancel it now', 4);
  b.speedUp = 20;
  await until(() => b.lines.some((l) => l.kind === 'tool' && l.tool === 'cancel_order'), 'a cancel attempt');
  await wait(300);
  expect((await findOrder('ORD-103'))!.status).toBe('Processing');
});

it('joins a sentence that was cut by a pause', async () => {
  await b.open();
  await fake.say('my order number is', 4);
  await b.turn('ORD 101 and 4321');
  expect(b.lines.filter((l) => l.kind === 'customer').map((l) => l.text)).toEqual(['my order number is ORD 101 and 4321']);
});
