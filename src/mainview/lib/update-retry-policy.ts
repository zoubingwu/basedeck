export const UPDATE_MAX_AUTO_RETRIES = 10;
export const UPDATE_RETRY_BASE_DELAY_MS = 5 * 1000;
export const UPDATE_RETRY_FACTOR = 2;
export const UPDATE_RETRY_MAX_DELAY_MS = 10 * 60 * 1000;
export const UPDATE_RETRY_JITTER_RATIO = 0.2;

export function getUpdateRetryDelayMs(
  retryAttempt: number,
  randomValue = Math.random(),
): number | null {
  if (
    !Number.isInteger(retryAttempt) ||
    retryAttempt < 1 ||
    retryAttempt > UPDATE_MAX_AUTO_RETRIES
  ) {
    return null;
  }

  const baseDelayMs = Math.min(
    UPDATE_RETRY_BASE_DELAY_MS * UPDATE_RETRY_FACTOR ** (retryAttempt - 1),
    UPDATE_RETRY_MAX_DELAY_MS,
  );
  const jitterWindowMs = Math.round(baseDelayMs * UPDATE_RETRY_JITTER_RATIO);
  const jitterOffsetMs = Math.round((randomValue * 2 - 1) * jitterWindowMs);

  return Math.max(1000, baseDelayMs + jitterOffsetMs);
}
