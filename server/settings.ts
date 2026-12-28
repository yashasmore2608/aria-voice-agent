// The Voice Control Panel's values. Kept on the server, not in the browser,
// because the manager who sets them and the customer who calls are different people.
import { readSetting, writeSetting } from './db.ts';
import type { VoiceOption, VoiceSettings } from '../shared/types.ts';

export const VOICES: VoiceOption[] = [
  { id: 'simran_enhi_customer', name: 'Simran', about: 'Built for mixed Hindi and English' },
  { id: 'aparna_hi_customer', name: 'Aparna', about: 'Sarvam’s first pick for Hindi support' },
  { id: 'ishita_enhi_customer', name: 'Ishita', about: 'Another mixed Hindi and English voice' },
];

export const DEFAULTS: VoiceSettings = {
  speed: 1,
  tone: 'Friendly',
  voice: VOICES[0].id,
  language: 'Auto',
  reply_length: 'Short',
  custom_instructions: '',
};

const oneOf = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

/** Never trust the browser: anything out of range falls back to the current value. */
export function clean(input: Partial<Record<keyof VoiceSettings, unknown>>, current: VoiceSettings): VoiceSettings {
  const speed = Number(input.speed ?? current.speed);
  return {
    speed: Number.isFinite(speed) ? Math.round(Math.min(1.3, Math.max(0.7, speed)) * 20) / 20 : current.speed,
    tone: oneOf(input.tone, ['Friendly', 'Formal', 'Empathetic'] as const, current.tone),
    voice: oneOf(input.voice, VOICES.map((v) => v.id), current.voice),
    language: oneOf(input.language, ['Auto', 'English', 'Hindi', 'Hinglish'] as const, current.language),
    reply_length: oneOf(input.reply_length, ['Short', 'Detailed'] as const, current.reply_length),
    custom_instructions:
      typeof input.custom_instructions === 'string'
        ? input.custom_instructions.slice(0, 600)
        : current.custom_instructions,
  };
}

let current = DEFAULTS;

// Reads and saves run one at a time, so a slow read cannot undo a newer save.
let queue: Promise<unknown> = Promise.resolve();
const inOrder = <T>(job: () => Promise<T>): Promise<T> => {
  const result = queue.then(job);
  queue = result.catch(() => {});
  return result;
};

async function read() {
  const saved = await readSetting('voice');
  if (saved) current = clean(JSON.parse(saved), DEFAULTS);
  return current;
}

/** The host may run several copies of this server, so the database has the final say. */
export const loadSettings = () => inOrder(read);

/** Live calls read this before every reply, which is why changes apply mid-call. */
export const getSettings = () => current;

export const updateSettings = (patch: Partial<VoiceSettings>) => inOrder(async () => {
  current = clean(patch, await read());
  await writeSetting('voice', JSON.stringify(current));
  return current;
});

export const resetSettings = () => updateSettings(DEFAULTS);
