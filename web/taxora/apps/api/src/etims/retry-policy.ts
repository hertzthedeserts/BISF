// When to try a failed submission again. Exponential backoff from 30s,
// capped at 1h, so a KRA outage costs few calls but recovery is quick.
// After MAX_ATTEMPTS the submission is FAILED and needs a manual retry.

export const MAX_ATTEMPTS = 10;
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;

/** Delay before the next try, given how many attempts have already failed (>= 1). */
export function backoffDelayMs(failedAttempts: number): number {
  const exp = Math.max(0, failedAttempts - 1);
  return Math.min(BASE_DELAY_MS * 2 ** exp, MAX_DELAY_MS);
}

export function shouldRetry(failedAttempts: number, retryable: boolean): boolean {
  return retryable && failedAttempts < MAX_ATTEMPTS;
}
