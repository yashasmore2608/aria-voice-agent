// Chat model client. Streams text and tool calls, and moves to a second model
// if the first one is overloaded or takes too long to say anything.
import { config, MODELS } from '../config.ts';
import { fromStatus, ProviderError } from './errors.ts';

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

interface ChatOptions {
  messages: ChatMessage[];
  tools?: unknown[];
  maxTokens: number;
  signal?: AbortSignal;
  /** Keeps one call on one machine, so its prompt cache is reused. */
  affinity?: string;
}

const FIRST_TOKEN_MS = 4500;

async function post(body: unknown, signal: AbortSignal, affinity?: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${config.sarvamUrl}/v2/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'api-subscription-key': config.sarvamKey,
        ...(affinity && { 'x-session-affinity': affinity }),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new ProviderError('The language model cannot be reached.', true);
  }
  if (!res.ok) {
    console.error('[llm]', res.status, (await res.text()).slice(0, 300));
    throw fromStatus('Language model', res.status, res.headers.get('retry-after'));
  }
  return res;
}

export type ChatChunk = { text: string } | { toolCalls: ToolCall[] };

async function* streamOnce(model: string, opts: ChatOptions): AsyncGenerator<ChatChunk> {
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), FIRST_TOKEN_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timer.signal]) : timer.signal;
  const calls: ToolCall[] = [];
  try {
    const res = await post({
      model, messages: opts.messages, tools: opts.tools, stream: true,
      max_tokens: opts.maxTokens, temperature: 0.4, parallel_tool_calls: false,
    }, signal, opts.affinity);

    const decoder = new TextDecoder();
    let buffer = '';
    for await (const bytes of res.body!) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        const delta = JSON.parse(data).choices?.[0]?.delta;
        if (!delta) continue;
        if (delta.content || delta.tool_calls) clearTimeout(timeout);
        if (delta.content) yield { text: delta.content };
        for (const part of delta.tool_calls ?? []) {
          // Tool calls arrive in pieces: the name first, then the arguments a few characters at a time.
          const call = (calls[part.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (part.id) call.id = part.id;
          if (part.function?.name) call.function.name = part.function.name;
          call.function.arguments += part.function?.arguments ?? '';
        }
      }
    }
  } catch (err) {
    if (timer.signal.aborted && !opts.signal?.aborted) throw new ProviderError('The language model is taking too long.', true);
    throw err;
  } finally {
    clearTimeout(timeout);
  }
  if (calls.length) yield { toolCalls: calls.filter(Boolean) };
}

export async function* streamChat(opts: ChatOptions): AsyncGenerator<ChatChunk> {
  let started = false;
  try {
    for await (const chunk of streamOnce(MODELS.chat, opts)) {
      started = true;
      yield chunk;
    }
  } catch (err) {
    // Once Aria has begun a sentence, a second model would start it over.
    if (started || opts.signal?.aborted || !(err instanceof ProviderError) || !err.retryable) throw err;
    console.warn(`[llm] ${err.message} Using ${MODELS.chatFallback}.`);
    yield* streamOnce(MODELS.chatFallback, opts);
  }
}

const MAX_WAIT_MS = 35_000;

/**
 * One answer that must match a JSON schema. Used after the call, when nobody is
 * waiting on the line, so a busy provider is worth waiting for. Tries three times.
 */
export async function chatJson<T>(model: string, messages: ChatMessage[], name: string, schema: object): Promise<T> {
  const ask = async () => {
    const res = await post({
      model, messages, max_tokens: 3000, temperature: 0.1,
      response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
    }, AbortSignal.timeout(30_000));
    const body = await res.json() as { choices: { message: { content: string } }[] };
    return JSON.parse(body.choices[0].message.content) as T;
  };
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (err) {
      // A SyntaxError is an answer that arrived cut off, which is rare. Asking again fixes it.
      const again = err instanceof SyntaxError || (err instanceof ProviderError && err.retryable);
      if (!again || attempt === 3) throw err;
      const wait = err instanceof ProviderError ? (err.waitMs ?? 1000) * attempt ** 2 : 0;
      await new Promise((done) => setTimeout(done, Math.min(wait, MAX_WAIT_MS)));
    }
  }
}
