/** Reliability primitive used by every network client in the POC.
 *  Retries transient failures with exponential backoff + full jitter, and honors an
 *  explicit `retryAfterMs` (e.g. from an HTTP 429 Retry-After header) when the caller
 *  surfaces one. Non-retryable errors are re-thrown immediately. */

export class RetryableError extends Error {
  constructor(message: string, readonly retryAfterMs?: number) {
    super(message);
    this.name = "RetryableError";
  }
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 5;
  const baseDelayMs = opts.baseDelayMs ?? 500;
  const maxDelayMs = opts.maxDelayMs ?? 20_000;

  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      const retryable = err instanceof RetryableError;
      if (!retryable || attempt >= maxAttempts) throw err;

      const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jittered = Math.random() * backoff; // full jitter
      const delayMs = err.retryAfterMs ?? jittered;

      opts.onRetry?.(attempt, delayMs, err);
      await sleep(delayMs);
    }
  }
}
