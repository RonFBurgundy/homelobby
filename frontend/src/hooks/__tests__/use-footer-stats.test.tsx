import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserStat } from '@homelobby/shared';

// Minimal hook harness: slot-indexed state/refs and deferred effects, re-run per "render".
const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: [] as Array<{ fn: () => void | (() => void); deps: readonly unknown[] | undefined }>,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  effectCursor: 0,
  pending: [] as Array<() => void | (() => void)>,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T): [T, (v: T) => void] => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = initial;
      return [h.slots[i] as T, (v: T) => void (h.slots[i] = v)];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = { current: initial };
      return h.slots[i] as { current: T };
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = h.effectCursor++;
      const prev = h.lastDeps[i];
      const changed = !prev || !deps || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        h.lastDeps[i] = deps;
        h.pending.push(fn);
      }
    },
  };
});

vi.mock('../../services', () => ({ fetchFooterStats: vi.fn() }));

import { fetchFooterStats } from '../../services';
import { useFooterStats } from '../useFooterStats';

const STAT: UserStat = { id: 'p:a', label: 'A', value: '1', serviceSlug: 'p' };
const fetchMock = vi.mocked(fetchFooterStats);

function render(active: boolean, userId: number | null, tick: number): readonly UserStat[] {
  h.cursor = 0;
  h.effectCursor = 0;
  const out = useFooterStats(active, userId, tick);
  const run = h.pending.splice(0);
  for (const fn of run) fn();
  return out;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('useFooterStats', () => {
  beforeEach(() => {
    h.slots.length = 0;
    h.lastDeps.length = 0;
    h.pending.length = 0;
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not fetch while inactive', () => {
    render(false, 1, 0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches once per mount, refetches on the refresh tick, and exposes the stats', async () => {
    fetchMock.mockResolvedValue([STAT]);
    expect(render(true, 1, 0)).toEqual([]);
    await flush();
    expect(render(true, 1, 0)).toEqual([STAT]);
    render(true, 1, 0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    render(true, 1, 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('hides the strip and warns once on error without throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce([STAT]).mockRejectedValueOnce(new Error('boom'));
    render(true, 1, 0);
    await flush();
    expect(render(true, 1, 0)).toEqual([STAT]);
    render(true, 1, 1);
    await flush();
    expect(render(true, 1, 1)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[discover-footer] stats unavailable; hiding stats strip', {
      message: 'boom',
    });
  });
});
