import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteMap, TasteMapWindow } from '@homelobby/shared';
import {
  BUILD_POLL_MS,
  TasteMapBuildTimeoutError,
  loadTasteMapUntilReady,
} from '../tasteMapLoader';

function map(status: 'ready' | 'building', window = '365d'): TasteMap {
  return { genres: [], artists: [], links: [], window, builtAt: '', status, name: '', deezerId: '', imageUrl: '' };
}

describe('loadTasteMapUntilReady', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('polls every 10 seconds while building and stops once ready', async () => {
    const fetchMap = vi.fn<(w: TasteMapWindow) => Promise<TasteMap>>();
    fetchMap
      .mockResolvedValueOnce(map('building'))
      .mockResolvedValueOnce(map('building'))
      .mockResolvedValueOnce(map('ready'));
    const onBuilding = vi.fn();
    const promise = loadTasteMapUntilReady({ fetchMap, window: '365d', isCancelled: () => false, onBuilding });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMap).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(BUILD_POLL_MS - 1);
    expect(fetchMap).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMap).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(BUILD_POLL_MS);
    const result = await promise;
    expect(result?.status).toBe('ready');
    expect(fetchMap).toHaveBeenCalledTimes(3);
    expect(onBuilding).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(BUILD_POLL_MS * 3);
    expect(fetchMap).toHaveBeenCalledTimes(3);
  });

  it('returns immediately when the first answer is ready', async () => {
    const fetchMap = vi.fn().mockResolvedValue(map('ready'));
    const result = await loadTasteMapUntilReady({ fetchMap, window: 'all', isCancelled: () => false });
    expect(result?.status).toBe('ready');
    expect(fetchMap).toHaveBeenCalledWith('all');
  });

  it('stops polling and resolves null when cancelled', async () => {
    const fetchMap = vi.fn().mockResolvedValue(map('building'));
    let cancelled = false;
    const promise = loadTasteMapUntilReady({ fetchMap, window: '30d', isCancelled: () => cancelled });
    await vi.advanceTimersByTimeAsync(0);
    cancelled = true;
    await vi.advanceTimersByTimeAsync(BUILD_POLL_MS);
    expect(await promise).toBeNull();
    expect(fetchMap).toHaveBeenCalledTimes(1);
  });

  it('gives up with a timeout error after maxPolls building answers', async () => {
    const fetchMap = vi.fn().mockResolvedValue(map('building'));
    const promise = loadTasteMapUntilReady({
      fetchMap,
      window: '365d',
      isCancelled: () => false,
      maxPolls: 3,
      intervalMs: 5,
    });
    const assertion = expect(promise).rejects.toBeInstanceOf(TasteMapBuildTimeoutError);
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
    expect(fetchMap).toHaveBeenCalledTimes(3);
  });

  it('propagates fetch failures', async () => {
    const fetchMap = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(
      loadTasteMapUntilReady({ fetchMap, window: '365d', isCancelled: () => false }),
    ).rejects.toThrow('boom');
  });
});
