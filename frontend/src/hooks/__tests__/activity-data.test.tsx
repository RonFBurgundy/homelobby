import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityFeedResponse, UserStatsResponse } from '@homelobby/shared';

type Cleanup = void | (() => void);

/** A tiny hook runner: state, refs and effects, supporting re-renders across calls. */
const runner = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  effects: [] as Array<{ fn: () => Cleanup; deps: unknown[] | undefined }>,
  prevDeps: [] as Array<unknown[] | undefined>,
}));

vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const i = runner.index++;
    if (!(i in runner.slots)) {
      runner.slots[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
    }
    return [runner.slots[i], (next: unknown) => void (runner.slots[i] = next)];
  },
  useRef: (initial: unknown) => {
    const i = runner.index++;
    runner.slots[i] ??= { current: initial };
    return runner.slots[i];
  },
  useCallback: (fn: unknown) => {
    runner.index++;
    return fn;
  },
  useEffect: (fn: () => Cleanup, deps?: unknown[]) => {
    const i = runner.index++;
    runner.effects.push({ fn, deps });
    if (runner.prevDeps.length <= i) {
      runner.prevDeps[i] = undefined;
    }
  },
}));

const fetchActivityMock = vi.hoisted(() => vi.fn());
const fetchActivityUsersMock = vi.hoisted(() => vi.fn());
const fetchStatsForMock = vi.hoisted(() => vi.fn());

vi.mock('../../services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services')>();
  return {
    ...actual,
    fetchActivity: fetchActivityMock,
    fetchActivityUsers: fetchActivityUsersMock,
    fetchStatsFor: fetchStatsForMock,
  };
});

import { fetchActivity } from '../../services/api';
import { useActivity } from '../useActivity';
import { useActivityUsers } from '../useActivityUsers';
import { useStats } from '../useStats';

function resetRunner(): void {
  runner.slots = [];
  runner.index = 0;
  runner.effects = [];
  runner.prevDeps = [];
}

function renderHook<T>(fn: () => T): T {
  runner.index = 0;
  runner.effects = [];
  const result = fn();
  for (let i = 0; i < runner.effects.length; i += 1) {
    const entry = runner.effects[i];
    if (entry === undefined) continue;
    entry.fn();
  }
  return result;
}

const EMPTY_FEED: ActivityFeedResponse = {
  scope: 'user',
  items: [],
  summary: { total: 0, byKind: [], byService: [], byUser: [] },
  sources: [],
};

const STATS: UserStatsResponse = { configured: false, reason: 'kept' };

function makeFetchMock(body: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  ) as unknown as typeof fetch;
}

beforeEach(() => {
  resetRunner();
  fetchActivityMock.mockReset();
  fetchActivityUsersMock.mockReset();
  fetchStatsForMock.mockReset();
});

describe('activity & admin per-user stats data layer', () => {
  it('fetchActivity builds the me, server and user URLs with kinds and services', async () => {
    const fetchImpl = makeFetchMock(EMPTY_FEED);

    await fetchActivity(
      { kind: 'me' },
      { kinds: ['watched', 'requested'], services: ['plex', 'seerr'] },
      fetchImpl,
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      '/api/activity/me?kinds=watched%2Crequested&services=plex%2Cseerr',
      expect.objectContaining({ method: 'GET' }),
    );

    await fetchActivity({ kind: 'server' }, { kinds: ['downloaded'], limit: 50 }, fetchImpl);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      '/api/admin/activity?kinds=downloaded&limit=50',
      expect.objectContaining({ method: 'GET' }),
    );

    await fetchActivity({ kind: 'user', userId: 7 }, { services: [] }, fetchImpl);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      3,
      '/api/admin/activity?userId=7',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('useActivity refetches when filters change and ignores a stale response', async () => {
    let resolveFirst!: (value: ActivityFeedResponse) => void;
    const firstPromise = new Promise<ActivityFeedResponse>((resolve) => {
      resolveFirst = resolve;
    });
    const secondFeed: ActivityFeedResponse = {
      ...EMPTY_FEED,
      summary: { ...EMPTY_FEED.summary, total: 2 },
    };

    fetchActivityMock.mockReturnValueOnce(firstPromise).mockResolvedValueOnce(secondFeed);

    renderHook(() => useActivity({ kind: 'me' }, { kinds: ['watched'] }));
    expect(fetchActivityMock).toHaveBeenCalledTimes(1);

    const state = renderHook(() => useActivity({ kind: 'me' }, { kinds: ['requested'] }));
    expect(fetchActivityMock).toHaveBeenCalledTimes(2);

    // Resolve the second request first, then the stale first request.
    await Promise.resolve();
    await Promise.resolve();
    resolveFirst({ ...EMPTY_FEED, summary: { ...EMPTY_FEED.summary, total: 99 } });
    await Promise.resolve();
    await Promise.resolve();

    // State should reflect the second response, not the stale 99.
    const latest = renderHook(() => useActivity({ kind: 'me' }, { kinds: ['requested'] }));
    expect(latest.data?.summary.total).toBe(2);
    expect(state.error).toBeNull();
  });

  it('useStats with a target calls the admin per-user URL and resets when the target changes', async () => {
    fetchStatsForMock.mockResolvedValue(STATS);

    renderHook(() => useStats(true, 1, { target: { userId: 42 }, initial: STATS }));
    expect(fetchStatsForMock).toHaveBeenCalledTimes(1);
    expect(fetchStatsForMock).toHaveBeenCalledWith({ userId: 42 }, false);

    renderHook(() => useStats(true, 1, { target: { userId: 43 } }));
    expect(fetchStatsForMock).toHaveBeenCalledTimes(2);
    expect(fetchStatsForMock).toHaveBeenLastCalledWith({ userId: 43 }, false);
  });

  it('useActivityUsers does nothing when disabled', () => {
    const result = renderHook(() => useActivityUsers(false));
    expect(fetchActivityUsersMock).not.toHaveBeenCalled();
    expect(result.users).toEqual([]);
    expect(result.loading).toBe(false);
    expect(result.error).toBeNull();
  });
});
