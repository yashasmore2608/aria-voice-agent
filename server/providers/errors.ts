/** A provider failure with a message that is safe and useful to show on screen. */
export class ProviderError extends Error {
  retryable: boolean;
  /** How long the provider asked us to wait, if it said. */
  waitMs?: number;
  constructor(message: string, retryable: boolean, waitMs?: number) {
    super(message);
    this.retryable = retryable;
    this.waitMs = waitMs;
  }
}

export function fromStatus(service: string, status: number, retryAfter?: string | null): ProviderError {
  if (status === 401 || status === 403) return new ProviderError(`${service}: the Sarvam API key is missing or invalid.`, false);
  if (status === 402) return new ProviderError(`${service}: the Sarvam credits have run out.`, false);
  if (status === 429) return new ProviderError(`${service}: too many requests right now.`, true, Number(retryAfter) * 1000 || undefined);
  return new ProviderError(`${service} is not responding (error ${status}).`, true);
}
