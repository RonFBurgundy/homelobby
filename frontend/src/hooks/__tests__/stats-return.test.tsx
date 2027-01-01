import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserStatsResponse } from '@homelobby/shared';

type Cleanup = void | (() => void);

/** A tiny hook runner: state, refs and effects, run once per `run` (no re-render). */
const runner = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  effects: [] as Array<() => Cleanup>,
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
  useEffect: (fn: () => Cleanup) => {
    runner.index++;
    runner.effects.push(fn);
  },
}));

const fetchStatsFor = vi.hoisted(() => vi.fn());
vi.mock('../../services', () => ({ fetchStatsFor }));

import { useStats } from '../useStats';

const STATS: UserStatsResponse = { configured: false, reason: 'kept' };

function mount(
  userId: number | null,
  options: Parameters<typeof useStats>[2],
): ReturnType<typeof useStats> {
  runner.slots = [];
  runner.index = 0;
  runner.effects = [];
  const result = useStats(true, userId, options);
  for (const effect of runner.effects) effect();
  return result;
}

beforeEach(() => {
  fetchStatsFor.mockReset();
  fetchStatsFor.mockResolvedValue(STATS);
});

describe('useStats on return to the page', () => {
  it('makes no request when kept stats are given', () => {
    const state = mount(1, { initial: STATS });
    expect(state.stats).toBe(STATS);
    expect(fetchStatsFor).not.toHaveBeenCalled();
  });

  it('requests once without kept stats', () => {
    mount(1, undefined);
    expect(fetchStatsFor).toHaveBeenCalledTimes(1);
    expect(fetchStatsFor).toHaveBeenCalledWith(null, false);
  });

  it('still refetches on Refresh', async () => {
    const state = mount(1, { initial: STATS });
    await state.refresh();
    expect(fetchStatsFor).toHaveBeenCalledWith(null, true);
  });
});
