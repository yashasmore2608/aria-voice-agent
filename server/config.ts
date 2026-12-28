// All environment variables are read here and nowhere else.
const env = process.env;

export const config = {
  port: Number(env.PORT ?? 8787),
  sarvamKey: env.SARVAM_API_KEY ?? '',
  // Overridden in tests, which run against scripts/fake-sarvam.ts.
  sarvamUrl: env.SARVAM_BASE_URL ?? 'https://api.sarvam.ai',
  databaseUrl: env.TURSO_DATABASE_URL || (env.VERCEL ? 'file:/tmp/aria.db' : 'file:data/aria.db'),
  databaseToken: env.TURSO_AUTH_TOKEN || undefined,
  maxConcurrentCalls: Number(env.MAX_CONCURRENT_CALLS || 5),
  maxCallMs: Number(env.MAX_CALL_MINUTES || 8) * 60_000,
  // How long the customer can be quiet before Aria checks in, and again before she hangs up.
  silenceMs: Number(env.SILENCE_MS || 9000),
};

export const MODELS = {
  stt: 'saaras:v4',
  // Recogniser language when the panel says Auto-detect. Hindi mode also hears English
  // and Hinglish. `npm run check` tells you if your account needs 'auto' instead.
  sttAutoLanguage: env.STT_AUTO_LANGUAGE || 'hi-IN',
  tts: 'bulbul:v4-flash',
  chat: 'sarvam-105b-conversations',
  // Same key, separate model: used when the main one is overloaded or slow.
  chatFallback: 'gemma4',
  // Writes the record and the score. sarvam-105b missed planted mistakes here,
  // see `npm run eval:score`. This one reasons first, which is fine once the call is over.
  reviewer: 'glm5.3-flash',
};
