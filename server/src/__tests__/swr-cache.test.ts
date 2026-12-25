import { describe, expect, it, vi } from 'vitest';
import { createSwrCache, isNoCacheRequest } from '../lib/swrCache.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createSwrCache', () => {
  it('serves fresh hits from cache without re-invoking load', async () => {
    let time = 1_000;
    const cache = createSwrCache<string>({
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 10,
      now: () => time,
    });
    const load = vi.fn(async () => 'v1');

    expect(await cache.get('k1', load)).toBe('v1');
    time += 59_999;
    expect(await cache.get('k1', load)).toBe('v1');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('serves stale hits immediately and refreshes once in the background', async () => {
    let time = 1_000;
    const cache = createSwrCache<string>({
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 10,
      now: () => time,
    });

    let callCount = 0;
    const bgDeferred = deferred<string>();
    const load = vi.fn(() => {
      callCount += 1;
      return callCount === 1 ? Promise.resolve('v1') : bgDeferred.promise;
    });

    expect(await cache.get('k1', load)).toBe('v1');
    expect(load).toHaveBeenCalledTimes(1);

    // Move into stale window (freshMs <= age < staleMs)
    time += 60_000;

    // Two concurrent stale hits both return 'v1' immediately and trigger only one background refresh.
    expect(await cache.get('k1', load)).toBe('v1');
    expect(await cache.get('k1', load)).toBe('v1');
    expect(load).toHaveBeenCalledTimes(2);

    bgDeferred.resolve('v2');
    await Promise.resolve();
    await Promise.resolve();

    // Next call sees the refreshed value.
    expect(await cache.get('k1', load)).toBe('v2');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('logs background refresh errors with the key and keeps stale value until staleMs passes', async () => {
    let time = 1_000;
    const warn = vi.fn<(obj: Record<string, unknown>, msg: string) => void>();
    const cache = createSwrCache<string>({
      name: 'test-cache',
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 10,
      now: () => time,
      logger: { warn },
    });

    const load = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('v1')
      .mockRejectedValueOnce(new Error('upstream timeout'))
      .mockResolvedValueOnce('v3');

    expect(await cache.get('books:hot', load)).toBe('v1');

    // Enter stale window; background refresh fails.
    time += 65_000;
    expect(await cache.get('books:hot', load)).toBe('v1');
    await new Promise((r) => setTimeout(r, 0));

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ cache: 'test-cache', key: 'books:hot', err: 'upstream timeout' }),
      expect.any(String),
    );

    // Still before staleMs: stale value is still served.
    time += 100_000;
    const loadDuringStale = vi.fn(async () => 'v2');
    expect(await cache.get('books:hot', loadDuringStale)).toBe('v1');
    await new Promise((r) => setTimeout(r, 0));

    // Advance past staleMs from the original entry (and new v2's staleMs).
    time += 700_000;
    expect(await cache.get('books:hot', load)).toBe('v3');
  });

  it('coalesces concurrent misses into a single load call', async () => {
    const cache = createSwrCache<string>({
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 10,
      now: () => 1_000,
    });

    const d = deferred<string>();
    const load = vi.fn(() => d.promise);

    const p1 = cache.get('shared', load);
    const p2 = cache.get('shared', load);
    const p3 = cache.get('shared', load);

    expect(load).toHaveBeenCalledTimes(1);
    d.resolve('resolved-once');

    expect(await Promise.all([p1, p2, p3])).toEqual([
      'resolved-once',
      'resolved-once',
      'resolved-once',
    ]);
  });

  it('propagates errors on a miss and does not cache them', async () => {
    const cache = createSwrCache<string>({
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 10,
      now: () => 1_000,
    });

    const failingLoad = vi.fn(async () => {
      throw new Error('502 bad gateway');
    });
    await expect(cache.get('k1', failingLoad)).rejects.toThrow('502 bad gateway');
    expect(cache.size()).toBe(0);

    const succeedingLoad = vi.fn(async () => 'recovered');
    expect(await cache.get('k1', succeedingLoad)).toBe('recovered');
    expect(succeedingLoad).toHaveBeenCalledTimes(1);
  });

  it('supports bypass to force a fresh load even when fresh', async () => {
    let time = 1_000;
    const cache = createSwrCache<string>({
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 10,
      now: () => time,
    });

    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('v1').mockResolvedValueOnce('v2');
    expect(await cache.get('k1', load)).toBe('v1');
    time += 5_000;
    expect(await cache.get('k1', load, { bypass: true })).toBe('v2');
    expect(load).toHaveBeenCalledTimes(2);
    expect(await cache.get('k1', load)).toBe('v2');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('invalidates all entries or by prefix and ignores pre-invalidation in-flight loads', async () => {
    const cache = createSwrCache<string>({
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 10,
      now: () => 1_000,
    });

    await cache.get('books:hot', async () => 'hot');
    await cache.get('books:new', async () => 'new');
    await cache.get('media:home', async () => 'home');

    cache.invalidate('books:');
    expect(cache.size()).toBe(1);

    const loadMedia = vi.fn(async () => 'home-2');
    expect(await cache.get('media:home', loadMedia)).toBe('home');
    expect(loadMedia).not.toHaveBeenCalled();

    // Start an in-flight miss, invalidate while it is running, then resolve it.
    const d = deferred<string>();
    const pending = cache.get('books:hot', () => d.promise);
    cache.invalidate();
    d.resolve('stale-in-flight');
    expect(await pending).toBe('stale-in-flight');

    // Cache must NOT have stored the pre-invalidation value.
    const freshLoad = vi.fn(async () => 'after-invalidate');
    expect(await cache.get('books:hot', freshLoad)).toBe('after-invalidate');
    expect(freshLoad).toHaveBeenCalledTimes(1);
  });

  it('evicts the least-recently-used entry when maxEntries is exceeded', async () => {
    const cache = createSwrCache<string>({
      freshMs: 60_000,
      staleMs: 600_000,
      maxEntries: 2,
      now: () => 1_000,
    });

    await cache.get('a', async () => 'A');
    await cache.get('b', async () => 'B');
    // Touch 'a' so 'b' becomes least-recently-used.
    expect(await cache.get('a', async () => 'A2')).toBe('A');

    await cache.get('c', async () => 'C');
    expect(cache.size()).toBe(2);

    const loadA = vi.fn(async () => 'A3');
    const loadB = vi.fn(async () => 'B2');
    expect(await cache.get('a', loadA)).toBe('A');
    expect(loadA).not.toHaveBeenCalled();
    expect(await cache.get('b', loadB)).toBe('B2');
    expect(loadB).toHaveBeenCalledTimes(1);
  });
});

describe('isNoCacheRequest', () => {
  it('detects no-cache directive case-insensitively', () => {
    expect(isNoCacheRequest('no-cache')).toBe(true);
    expect(isNoCacheRequest('NO-CACHE, max-age=0')).toBe(true);
    expect(isNoCacheRequest('private, no-cache')).toBe(true);
    expect(isNoCacheRequest(['max-age=0', 'no-cache'])).toBe(true);
    expect(isNoCacheRequest('max-age=60')).toBe(false);
    expect(isNoCacheRequest('no-store')).toBe(false);
    expect(isNoCacheRequest(undefined)).toBe(false);
  });
});
