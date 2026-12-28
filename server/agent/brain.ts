// What Aria says and does, as text only. It knows nothing about audio, so the
// same code runs in a live call and in `npm run eval`.
import { streamChat, type ChatMessage, type ToolCall } from '../providers/llm.ts';
import { getSettings } from '../settings.ts';
import { detectLanguage } from '../call/language.ts';
import { SentenceSplitter } from '../call/speech.ts';
import { checkSentence, SAFE_LINE } from './guard.ts';
import { buildPrompt, LINES, maxTokens } from './prompt.ts';
import { isToolName, newContext, runTool, TOOL_SCHEMAS, type ToolResult } from './tools.ts';
import type { Language, ToolName } from '../../shared/types.ts';

export type BrainEvent =
  | { type: 'sentence'; text: string; fixed?: boolean }
  | { type: 'blocked'; original: string; why: string }
  | { type: 'tool'; name: ToolName; args: Record<string, unknown>; result: ToolResult };

const MAX_STEPS = 4;

export class Brain {
  readonly ctx = newContext();
  detected: Language = 'English';
  private history: ChatMessage[] = [{ role: 'user', content: '[Call connected]' }];
  private customerSaid = '';
  private lastSpoken: { role: 'assistant'; content: string | null } | null = null;
  private callId: string;

  constructor(callId: string) { this.callId = callId; }

  /** The panel's choice wins. On Auto, follow the customer. */
  get language(): Language {
    const { language } = getSettings();
    return language === 'Auto' ? this.detected : language;
  }

  hear(text: string) {
    this.detected = detectLanguage(text, this.detected);
    this.customerSaid += ` ${text}`;
    const last = this.history.at(-1)!;
    if (last.role === 'user' && this.history.length > 1) {
      // They kept talking before Aria answered: treat it as one turn.
      last.content += ` ${text}`;
      this.ctx.lastCustomerLine += ` ${text}`;
    } else {
      this.history.push({ role: 'user', content: text });
      this.ctx.lastCustomerLine = text;
    }
  }

  /** Records what Aria said, so the next turn and the cancellation check can see it. */
  said(text: string) {
    this.lastSpoken = { role: 'assistant', content: text };
    this.history.push(this.lastSpoken);
    this.ctx.lastAriaLine = text;
  }

  /** After an interruption, remember only the part the customer actually heard. */
  onlyHeard(text: string) {
    if (this.lastSpoken && this.history.at(-1) === this.lastSpoken) this.lastSpoken.content = text || '...';
    else this.said(text || '...');
    this.ctx.lastAriaLine = text;
  }

  /** The browser's exact playback time arrives a moment later than our estimate. */
  correctHeard(text: string) {
    if (this.lastSpoken) this.lastSpoken.content = text || '...';
    this.ctx.lastAriaLine = text;
  }

  async *reply(signal?: AbortSignal): AsyncGenerator<BrainEvent> {
    const settings = getSettings();
    let spokeAtAll = false;

    for (let step = 0; step < MAX_STEPS; step++) {
      const system = buildPrompt({
        settings, language: this.language, verified: [...this.ctx.verified.values()], handoff: this.ctx.handoff,
      });
      const splitter = new SentenceSplitter();
      let text = '';

      const vet = (sentence: string): BrainEvent[] => {
        const violation = checkSentence(sentence, {
          verified: this.ctx.verified.values(), customInstructions: settings.custom_instructions, customerSaid: this.customerSaid,
        });
        const spoken = violation ? SAFE_LINE[this.language] : sentence;
        text += `${text ? ' ' : ''}${spoken}`;
        spokeAtAll = true;
        const say: BrainEvent = { type: 'sentence', text: spoken };
        return violation ? [{ type: 'blocked', original: sentence, why: violation.why }, say] : [say];
      };

      let calls: ToolCall[] | undefined;
      for await (const chunk of streamChat({
        messages: [{ role: 'system', content: system }, ...this.history],
        tools: TOOL_SCHEMAS, maxTokens: maxTokens(settings), signal, affinity: this.callId,
      })) {
        if ('toolCalls' in chunk) calls = chunk.toolCalls;
        else for (const s of splitter.push(chunk.text)) yield* vet(s);
      }
      for (const s of splitter.flush()) yield* vet(s);
      if (signal?.aborted) return;

      if (!calls?.length || this.ctx.handoff) {
        if (!text) {
          text = this.ctx.handoff ? LINES.handoff[this.language] : LINES.trouble[this.language];
          yield { type: 'sentence', text, fixed: true };
        }
        this.said(text);
        return;
      }

      this.history.push({ role: 'assistant', content: text || null, tool_calls: calls });
      // A lookup needs a second trip to the model. Say something short instead of leaving a gap.
      if (!spokeAtAll && calls.some((c) => c.function.name !== 'transfer_to_human')) {
        spokeAtAll = true;
        yield { type: 'sentence', text: LINES.checking[this.language], fixed: true };
      }
      // No early exit in this loop: every call must get its result, or the next request is invalid.
      for (const call of calls) {
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* the tool asks for the missing values */ }
        const result = await runTool(call.function.name, args, this.ctx);
        this.history.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        if (isToolName(call.function.name)) yield { type: 'tool', name: call.function.name, args, result };
      }
    }
    this.said(LINES.trouble[this.language]);
    yield { type: 'sentence', text: LINES.trouble[this.language], fixed: true };
  }
}
