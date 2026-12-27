/**
 * Exponential backoff with jitter, capped. attempt is 1-based:
 * attempt 1 -> ~base, attempt 2 -> ~2*base, attempt 3 -> ~4*base, ...
 */
export function backoffMs(attempt, { baseMs = 1000, maxMs = 60000, random = Math.random } = {}) {
  const exponential = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  const jitter = exponential * 0.25 * random();
  return Math.round(exponential + jitter);
}

export function isRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * fetch with timeout + retry on network errors and retryable HTTP statuses.
 * Non-retryable responses (e.g. 404) are returned to the caller as-is.
 * Throws only after retries are exhausted; the caller decides dead-lettering.
 */
export async function fetchWithRetry(url, options = {}, {
  retries = 3,
  timeoutMs = 10000,
  baseMs = 1000,
  fetchImpl = fetch,
  sleepImpl = sleep,
} = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: options.signal || AbortSignal.timeout(timeoutMs),
      });
      if (!isRetryableStatus(response.status) || attempt > retries) {
        return response;
      }
      lastError = new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    } catch (err) {
      lastError = err;
      if (attempt > retries) throw lastError;
    }
    await sleepImpl(backoffMs(attempt, { baseMs }));
  }
  throw lastError;
}
