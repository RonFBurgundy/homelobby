import { describe, expect, it, vi } from 'vitest';
import type { TasteMap, TasteMapWindow } from '@homelobby/shared';
import { TASTE_MAP_STALE_MS, TasteMapCache } from '../tasteMapCache';

function map(window: TasteMapWindow, status: 'ready' | 'building' = 'ready'): TasteMap {
  return { window, status, genres: [], artists: [], links: [] } as unknown as TasteMap;
}

describe('TasteMapCache', () => {
  it('shares one request between concurrent loads of a window', async () => {
    const cache = new TasteMapCache();
    const fetchMap = vi.fn(async (w: TasteMapWindow) => map(w));
    const [a, b] = await Promise.all([cache.load(1, '365d', fetchMap), cache.load(1, '365d', fetchMap)]);
    expect(fetchMap).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(cache.peek(1, '365d')?.map).toBe(a);
  });

  it('treats a fresh entry as fresh and an old one as stale', async () => {
    let now = 1_000;
    const cache = new TasteMapCache(() => now);
    await cache.load(1, '30d', async (w) => map(w));
    const entry = cache.peek(1, '30d');
    expect(entry && cache.isStale(entry)).toBe(false);
    now += TASTE_MAP_STALE_MS + 1;
    expect(entry && cache.isStale(entry)).toBe(true);
  });

  it('keeps the cached map while a background refresh replaces it', async () => {
    let now = 0;
    const cache = new TasteMapCache(() => now);
    const first = map('all');
    await cache.load(1, 'all', async () => first);
    now += TASTE_MAP_STALE_MS + 1;
    const second = map('all');
    const fetchMap = vi.fn(async () => second);
    expect(cache.peek(1, 'all')?.map).toBe(first);
    await cache.load(1, 'all', fetchMap);
    expect(fetchMap).toHaveBeenCalledTimes(1);
    expect(cache.peek(1, 'all')?.map).toBe(second);
  });

  it('does not store building placeholders and forwards them to listeners', async () => {
    vi.useFakeTimers();
    try {
      const cache = new TasteMapCache();
      const answers = [map('365d', 'building'), map('365d')];
      const fetchMap = vi.fn(async () => answers.shift() as TasteMap);
      const seen: TasteMap[] = [];
      const pending = cache.load(1, '365d', fetchMap, (m) => seen.push(m));
      await vi.advanceTimersByTimeAsync(10_000);
      const ready = await pending;
      expect(seen).toHaveLength(1);
      expect(cache.peek(1, '365d')?.map).toBe(ready);
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidates one window or all', async () => {
    const cache = new TasteMapCache();
    await cache.load(1, '30d', async (w) => map(w));
    await cache.load(1, '365d', async (w) => map(w));
    cache.invalidate(1, '30d');
    expect(cache.peek(1, '30d')).toBeUndefined();
    expect(cache.peek(1, '365d')).toBeDefined();
    cache.invalidate(1);
    expect(cache.peek(1, '365d')).toBeUndefined();
  });

  it('clears everything when another user, or nobody, asks', async () => {
    const cache = new TasteMapCache();
    await cache.load(1, '365d', async (w) => map(w));
    expect(cache.peek(2, '365d')).toBeUndefined();
    await cache.load(2, '365d', async (w) => map(w));
    expect(cache.peek(null, '365d')).toBeUndefined();
    expect(cache.peek(2, '365d')).toBeUndefined();
  });

  it('prefetch fetches once and skips a cached window', async () => {
    const cache = new TasteMapCache();
    const fetchMap = vi.fn(async (w: TasteMapWindow) => map(w));
    cache.prefetch(1, '365d', fetchMap);
    cache.prefetch(1, '365d', fetchMap);
    await vi.waitFor(() => expect(cache.peek(1, '365d')).toBeDefined());
    cache.prefetch(1, '365d', fetchMap);
    expect(fetchMap).toHaveBeenCalledTimes(1);
  });
});
