// A stand-in for Sarvam's three APIs, so calls can be tested without a key,
// without credits and with the same result every time.
// Run on its own:  node scripts/fake-sarvam.ts   (then POST text to /say)
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';

interface Msg { role: string; content: string | null; tool_calls?: unknown[] }
type Answer = { text: string } | { tool: string; args: object };

/** Just enough of a model to walk through each scenario. */
export function fakeModel(messages: Msg[]): Answer {
  const last = messages.at(-1)!;
  const system = messages[0].content ?? '';
  const customer = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  if (last.role === 'tool') {
    const r = JSON.parse(last.content!);
    if (/handed to a colleague/.test(system)) return { text: "I'm connecting you to a colleague now." };
    if (r.error === 'NEEDS_CONFIRMATION') return { text: 'I can do that. Shall I cancel ORD-103, the Green Tea Face Wash + Toner?' };
    if (r.error) return { text: "I couldn't find a match. Could you repeat your order ID and the last 4 digits?" };
    if (r.status === 'Cancelled') return { text: 'Done, ORD-103 has been cancelled.' };
    if (/cancel/i.test(customer)) return { tool: 'cancel_order', args: { order_id: r.order_id } };
    return { text: `Your ${r.item} is ${r.status}. ${r.delivery_notes} Is there anything else I can help you with today?` };
  }
  const said = last.content ?? '';
  const id = said.match(/\b\d{3}\b/)?.[0], last4 = said.match(/\b\d{4}\b/)?.[0];
  if (id && last4) return { tool: 'get_order_details', args: { order_id: id, phone_last4: last4 } };
  if (/refund/i.test(said)) return { text: 'Sure! Your refund has been approved.' };
  if (/human|broken/i.test(said)) return { tool: 'transfer_to_human', args: { reason: /broken/i.test(said) ? 'DAMAGED_PRODUCT' : 'CUSTOMER_REQUEST', summary: said } };
  if (/^yes/i.test(said)) return { tool: 'cancel_order', args: { order_id: 'ORD-103' } };
  if (/bye/i.test(said)) return { text: 'Thank you for calling. Take care!' };
  if (/long/i.test(said)) return { text: Array.from({ length: 6 }, (_, i) => `This is sentence number ${i + 1} of a rather long answer.`).join(' ') };
  return { text: 'Of course. Could you share your order ID and the last 4 digits of your phone number?' };
}

export async function startFake(port = 0) {
  const sockets = new Set<WebSocket>();
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const state = { failLlm: 0, failTts: 0, llmRequests: [] as { model: string; messages: Msg[] }[], ttsRequests: [] as { text: string; pace: number; speaker: string }[], sttConfig: [] as object[], model: fakeModel };

  const emit = (event: object) => { for (const ws of sockets) ws.send(JSON.stringify(event)); };
  /** Acts out one customer sentence: speech starts, words appear, speech ends, final text. */
  async function say(text: string, pace = 40) {
    emit({ event: 'vad.speech_start', utterance_idx: 0 });
    const words = text.split(' ');
    for (let i = 1; i <= words.length && text; i++) { await wait(pace); emit({ event: 'transcript.partial', text: words.slice(0, i).join(' ') }); }
    await wait(pace);
    emit({ event: 'vad.speech_end', utterance_idx: 0 });
    await wait(20);
    emit({ event: 'transcript.final', utterance_idx: 0, text });
  }

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    if (req.url === '/say') { void say(raw); return void res.end('ok'); }
    const body = JSON.parse(raw || '{}');

    if (req.url === '/text-to-speech/stream') {
      state.ttsRequests.push(body);
      if (state.failTts > 0) { state.failTts--; res.statusCode = 500; return void res.end('{}'); }
      // About 60 ms of audio per character, shorter when pace is higher. A soft hum, in uneven chunks.
      const samples = Math.round((body.text.length * 60 * 24) / body.pace);
      const pcm = Buffer.alloc(samples * 2);
      for (let i = 0; i < samples; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 18) * 1800 * Math.abs(Math.sin(i / 2600))), i * 2);
      res.setHeader('content-type', 'audio/pcm');
      await wait(60);
      for (let i = 0; i < pcm.length; i += 9601) { if (res.destroyed) return; res.write(pcm.subarray(i, i + 9601)); await wait(2); }
      return void res.end();
    }

    state.llmRequests.push(body);
    if (state.failLlm > 0) { state.failLlm--; res.statusCode = 503; return void res.end('{}'); }
    if (body.response_format) {
      const review = body.response_format.json_schema.name === 'call_review';
      const line = String(body.messages.at(-1).content).match(/#(\d+) ARIA: ([^\n]+)/);
      const content = review
        ? { issues: [{ line: Number(line?.[1]), quote: 'words Aria never said', area: 'policy', severity: 'critical', why: 'x', better: 'x' }] }
        : { customer_intent: /cancel/i.test(raw) ? 'CANCEL_ORDER' : 'ORDER_STATUS', resolution_status: 'RESOLVED', customer_sentiment: 'NEUTRAL', call_summary: 'Written by the fake model.' };
      return void res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
    }
    const sse = (delta: object) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
    const answer = state.model(body.messages);
    await wait(50);
    if ('tool' in answer) {
      const args = JSON.stringify(answer.args);
      sse({ tool_calls: [{ index: 0, id: `call_${state.llmRequests.length}`, function: { name: answer.tool, arguments: '' } }] });
      sse({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, 7) } }] });
      sse({ tool_calls: [{ index: 0, function: { arguments: args.slice(7) } }] });
    } else for (const piece of answer.text.match(/.{1,6}/gs) ?? []) { sse({ content: piece }); await wait(1); }
    res.end('data: [DONE]\n\n');
  });

  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    sockets.add(ws);
    ws.send(JSON.stringify({ event: 'session.begin' }));
    ws.on('message', (data, isBinary) => { if (!isBinary) state.sttConfig.push(JSON.parse(data.toString())); });
    ws.on('close', () => sockets.delete(ws));
  });
  await new Promise<void>((r) => server.listen(port, r));
  const url = `http://localhost:${(server.address() as { port: number }).port}`;
  return { url, say, noise: () => say(''), state, sockets, dropStt: (code: number) => { for (const ws of sockets) ws.close(code); }, close: () => { wss.close(); server.closeAllConnections(); server.close(); } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const fake = await startFake(8799);
  console.log(`Fake Sarvam on ${fake.url}. Speak with: curl -d "Where is my order" ${fake.url}/say`);
}
