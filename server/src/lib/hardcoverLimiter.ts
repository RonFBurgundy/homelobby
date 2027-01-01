/**
 * Serial, rate-aware queue for Hardcover GraphQL calls. Hardcover allows about 60 requests a
 * minute per token, so every client that shares a limiter is spaced out together.
 */
export interface HardcoverLimiter {
  run(request: () => Promise<Response>): Promise<Response>;
}

export interface HardcoverLimiterOptions {
  minIntervalMs: number;
  maxRetries: number;
  defaultRetryAfterMs: number;
  maxRetryAfterMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createHardcoverLimiter(options: HardcoverLimiterOptions): HardcoverLimiter {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? realSleep;
  let tail: Promise<unknown> = Promise.resolve();
  let lastStartedAt: number | null = null;

  /** `Retry-After` is either whole seconds or an HTTP date. */
  function retryAfterMs(header: string | null): number {
    const value = header?.trim() ?? '';
    let delay = options.defaultRetryAfterMs;
    if (/^\d+$/.test(value)) {
      delay = Number(value) * 1_000;
    } else if (/[a-z]/i.test(value)) {
      const date = Date.parse(value);
      if (!Number.isNaN(date)) delay = date - now();
    }
    return Math.min(Math.max(delay, 0), options.maxRetryAfterMs);
  }

  async function attempt(request: () => Promise<Response>): Promise<Response> {
    if (lastStartedAt !== null) {
      const wait = lastStartedAt + options.minIntervalMs - now();
      if (wait > 0) await sleep(wait);
    }
    lastStartedAt = now();
    return request();
  }

  async function execute(request: () => Promise<Response>): Promise<Response> {
    let response = await attempt(request);
    for (let retry = 0; retry < options.maxRetries && response.status === 429; retry += 1) {
      await sleep(retryAfterMs(response.headers.get('Retry-After')));
      response = await attempt(request);
    }
    return response;
  }

  return {
    run(request) {
      const next = (): Promise<Response> => execute(request);
      // Runs after the previous caller settles either way; its failure stays its own.
      const result = tail.then(next, next);
      tail = result;
      return result;
    },
  };
}

export const sharedHardcoverLimiter = createHardcoverLimiter({
  minIntervalMs: 1_000,
  maxRetries: 1,
  defaultRetryAfterMs: 2_000,
  maxRetryAfterMs: 10_000,
});

/** For tests and callers that do not opt in. */
export const passthroughHardcoverLimiter: HardcoverLimiter = { run: (request) => request() };
