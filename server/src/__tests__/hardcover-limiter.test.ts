import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { createHardcoverLimiter, type HardcoverLimiterOptions } from '../lib/hardcoverLimiter.js';
import { createAuthorInfoClient } from '../providers/authorInfo.js';

function setup(overrides: Partial<HardcoverLimiterOptions> = {}) {
  let clock = Date.parse('2027-01-01T00:00:00Z');
  const sleeps: number[] = [];
  const limiter = createHardcoverLimiter({
    minIntervalMs: 0,
    maxRetries: 1,
    defaultRetryAfterMs: 2_000,
    maxRetryAfterMs: 10_000,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    ...overrides,
  });
  return { limiter, sleeps, now: () => clock };
}

function deferred() {
  let resolve: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function limited(retryAfter?: string): Response {
  return new Response('', {
    status: 429,
    ...(retryAfter === undefined ? {} : { headers: { 'Retry-After': retryAfter } }),
  });
}

const ok = (): Response => new Response('{}', { status: 200 });

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('Hardcover limiter', () => {
  it('runs one request at a time, first in first out', async () => {
    const { limiter } = setup();
    const gates = [deferred(), deferred(), deferred()];
    const started: number[] = [];
    const results = gates.map((gate, index) =>
      limiter.run(() => {
        started.push(index);
        return gate.promise;
      }),
    );

    for (const [index, gate] of gates.entries()) {
      await flush();
      expect(started).toEqual([0, 1, 2].slice(0, index + 1));
      gate.resolve(ok());
    }
    await Promise.all(results);
  });

  it('spaces request starts by the minimum interval', async () => {
    const { limiter, sleeps, now } = setup({ minIntervalMs: 1_000 });
    const starts: number[] = [];
    const request = async (): Promise<Response> => {
      starts.push(now());
      return ok();
    };

    await Promise.all([limiter.run(request), limiter.run(request)]);

    expect(sleeps).toEqual([1_000]);
    expect((starts[1] ?? 0) - (starts[0] ?? 0)).toBe(1_000);
  });

  it.each([
    ['seconds', '3', 3_000],
    ['an HTTP date', 'Fri, 01 Jan 2027 00:00:04 GMT', 4_000],
    ['a past date', 'Thu, 31 Dec 2026 00:00:00 GMT', 0],
    ['too long a wait', '120', 10_000],
    ['an unreadable value', '-5', 2_000],
    ['no header', undefined, 2_000],
  ])('retries a 429 after Retry-After with %s', async (_name, header, expected) => {
    const { limiter, sleeps } = setup();
    const request = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(limited(header))
      .mockResolvedValueOnce(ok());

    const response = await limiter.run(request);

    expect(response.status).toBe(200);
    expect(request).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([expected]);
  });

  it('returns the last 429 once retries run out', async () => {
    const { limiter, sleeps } = setup();
    const second = limited();
    const request = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(second);

    expect(await limiter.run(request)).toBe(second);
    expect(request).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([2_000]);
  });

  it('holds the queue while waiting to retry', async () => {
    const { limiter } = setup();
    const order: string[] = [];
    const replies = [limited(), ok()];
    const first = limiter.run(async () => {
      order.push('first');
      return replies.shift() ?? ok();
    });
    const second = limiter.run(async () => {
      order.push('second');
      return ok();
    });

    await Promise.all([first, second]);

    expect(order).toEqual(['first', 'first', 'second']);
  });

  it('rejects only the failing caller and keeps the queue going', async () => {
    const { limiter } = setup();
    const failing = limiter.run(() => Promise.reject(new Error('network down')));
    const following = limiter.run(async () => ok());

    await expect(failing).rejects.toThrow('network down');
    await expect(following).resolves.toMatchObject({ status: 200 });
  });

  it('lets an author lookup recover from a 429 without falling back', async () => {
    const { limiter } = setup();
    const replies = [
      limited(),
      new Response(
        JSON.stringify({ data: { authors: [{ name: 'Ann Leckie', slug: 'ann-leckie' }] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ];
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => replies.shift() ?? limited());
    const warn = vi.fn();
    const client = createAuthorInfoClient({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        HARDCOVER_API_TOKEN: 'hc-secret-token',
      }),
      fetchImpl,
      log: { warn },
      hardcoverLimiter: limiter,
    });

    const profile = await client.getAuthor('Ann Leckie');

    expect(profile?.source).toBe('hardcover');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(warn).not.toHaveBeenCalledWith(expect.anything(), 'Hardcover author lookup failed');
  });
});
