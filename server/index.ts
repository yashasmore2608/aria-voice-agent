import { createServer } from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';
import { waitUntil } from '@vercel/functions';
import { config } from './config.ts';
import { getCall, initDb, listCalls, listOrders, resetOrders } from './db.ts';
import { GREETING } from './agent/prompt.ts';
import { speakWav } from './providers/tts.ts';
import { ProviderError } from './providers/errors.ts';
import { CallSession } from './call/session.ts';
import { loadSettings, resetSettings, updateSettings, VOICES } from './settings.ts';
import type { ClientEvent, VoiceSettings } from '../shared/types.ts';

await initDb();
await loadSettings();

const live = new Set<CallSession>();
const app = express();
app.use(express.json({ limit: '20kb' }));

// ---- What the page needs when it opens ----
app.get('/api/state', async (_req, res) => {
  const [orders, calls, settings] = await Promise.all([listOrders(), listCalls(), loadSettings()]);
  res.json({ settings, voices: VOICES, orders, calls, has_key: Boolean(config.sarvamKey) });
});
app.get('/api/health', (_req, res) => { res.json({ ok: true, live_calls: live.size }); });

// ---- Voice Control Panel ----
const applyLive = (settings: VoiceSettings) => { for (const call of live) call.onSettings(settings); return settings; };
app.put('/api/settings', async (req, res) => { res.json(applyLive(await updateSettings(req.body ?? {}))); });
app.post('/api/settings/reset', async (_req, res) => { res.json(applyLive(await resetSettings())); });

app.get('/api/voices/:id/preview', async (req, res) => {
  if (!VOICES.some((v) => v.id === req.params.id)) { res.status(404).json({ error: 'No such voice.' }); return; }
  const { tone, language, speed } = await loadSettings();
  const lang = language === 'Auto' ? 'Hinglish' : language;
  const wav = await speakWav(GREETING[tone][lang], { voice: req.params.id, speed, language: lang });
  res.type('audio/wav').set('cache-control', 'no-store').send(wav);
});

// ---- Orders and history ----
app.post('/api/orders/reset', async (_req, res) => {
  await resetOrders();
  for (const call of live) void call.sendOrders();
  res.json(await listOrders());
});
app.get('/api/calls', async (_req, res) => { res.json(await listCalls()); });
app.get('/api/calls/:id', async (req, res) => {
  const call = await getCall(req.params.id);
  if (call) res.json(call); else res.status(404).json({ error: 'No such call.' });
});

app.use(express.static('dist', { index: 'index.html' }));
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (!(err instanceof ProviderError)) console.error('[http]', err);
  res.status(502).json({ error: err instanceof ProviderError ? err.message : 'Something went wrong on our side.' });
});

// ---- Live calls ----
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

server.on('upgrade', (req, socket, head) => {
  // Only our own page may open a call, so nobody can embed it and spend the credits.
  const origin = req.headers.origin ? new URL(req.headers.origin).host : null;
  if (!req.url?.startsWith('/call') || origin !== req.headers.host) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const refuse = (message: string) => { ws.send(JSON.stringify({ type: 'error', message, fatal: true })); ws.close(); };
    if (!config.sarvamKey) return refuse('No Sarvam API key is set on the server. Add SARVAM_API_KEY to .env and restart.');
    if (live.size >= config.maxConcurrentCalls) return refuse('All lines are busy right now. Please try again in a minute.');

    const call = new CallSession(ws);
    live.add(call);
    ws.on('message', (data, isBinary) => {
      if (isBinary) return call.onAudio(data as Buffer);
      try { call.onClient(JSON.parse(data.toString()) as ClientEvent); } catch { /* ignore a malformed message */ }
    });
    ws.on('close', () => { live.delete(call); waitUntil(call.finish('disconnected')); }); // keeps Vercel awake until the record is saved
    ws.on('error', () => ws.close());
    call.start().catch((err) => { console.error('[call] could not start', err); refuse('The call could not be started. Please try again.'); });
  });
});

// On Vercel the platform does the listening, see api/server.ts.
if (!process.env.VERCEL) server.listen(config.port, () => {
  console.log(`Aria is on http://localhost:${config.port}`);
  if (!config.sarvamKey) console.warn('SARVAM_API_KEY is empty. The page will open, but calls need a key.');
});

export default server;
