import { expect, it } from 'vitest';
import { writeSetting } from '../server/db.ts';
import { b, fake, getSettings, until, updateSettings, useCalls } from './harness.ts';

useCalls();

it('checks in once, then ends the call politely', async () => {
  await b.open();
  await until(() => b.status === 'ended', 'the call to end by itself');
  expect(b.aria.map((l) => l.text)).toEqual([expect.stringContaining("I'm Aria"), expect.stringContaining('still there'), expect.stringContaining('Goodbye')]);
  expect(b.of('ended')[0].reason).toBe('silence');
  await until(() => b.record, 'the record');
  expect(b.record!.record!.resolution_status).toBe('ABANDONED');
});

it('applies speed, tone and voice from the next reply', async () => {
  await b.open();
  await b.turn('hello I need help');
  const settings = await updateSettings({ speed: 1.3, tone: 'Formal', voice: 'aparna_hi_customer', language: 'English' });
  b.session.onSettings(settings);
  await b.turn('where is my order');
  expect(fake.state.ttsRequests[0]).toMatchObject({ pace: 1, speaker: 'simran_enhi_customer' });
  expect(fake.state.ttsRequests.at(-1)).toMatchObject({ pace: 1.3, speaker: 'aparna_hi_customer' });
  expect(fake.state.llmRequests.at(-1)!.messages[0].content).toContain('Tone: Formal');
  expect(fake.state.sttConfig).toContainEqual({ event: 'config.update', language_code: 'en-IN' });
  expect(b.lines.some((l) => l.kind === 'note' && l.note === 'settings')).toBe(true);
});

it('picks up a change that was saved by another copy of the server', async () => {
  await b.open();
  await writeSetting('voice', JSON.stringify({ ...getSettings(), speed: 1.3, tone: 'Formal' }));
  b.session.onClient({ type: 'settings_changed' });
  await until(() => b.lines.some((l) => l.kind === 'note' && l.note === 'settings'), 'the settings note');
  await b.turn('where is my order');
  expect(fake.state.ttsRequests.at(-1)).toMatchObject({ pace: 1.3 });
  expect(fake.state.llmRequests.at(-1)!.messages[0].content).toContain('Tone: Formal');
});

it('keeps both changes when two saves arrive together', async () => {
  await Promise.all([updateSettings({ speed: 1.2 }), updateSettings({ tone: 'Formal' })]);
  expect(getSettings()).toMatchObject({ speed: 1.2, tone: 'Formal' });
});

it('ends after a goodbye', async () => {
  await b.open();
  await b.turn('nothing else thank you bye');
  await until(() => b.of('ended').length, 'the call to end');
  expect(b.of('ended')[0].reason).toBe('completed');
  expect(getSettings().speed).toBe(1);
});
