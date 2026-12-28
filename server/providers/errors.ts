/** A provider failure with a message that is safe and useful to show on screen. */
export class ProviderError extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

export function fromStatus(service: string, status: number): ProviderError {
  if (status === 401 || status === 403) return new ProviderError(`${service}: the Sarvam API key is missing or invalid.`, false);
  if (status === 402) return new ProviderError(`${service}: the Sarvam credits have run out.`, false);
  if (status === 429) return new ProviderError(`${service}: too many requests right now.`, true);
  return new ProviderError(`${service} is not responding (error ${status}).`, true);
}
