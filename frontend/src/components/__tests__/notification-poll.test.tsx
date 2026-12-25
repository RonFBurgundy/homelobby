import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  effectCursor: 0,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
  memoSlots: [] as Array<{ value: unknown; deps: readonly unknown[] }>,
  memoCursor: 0,
  callbackSlots: [] as Array<{ fn: unknown; deps: readonly unknown[] }>,
  callbackCursor: 0,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (v: T | ((prev: T) => T)) => void] => {
      const i = h.cursor++;
      if (!(i in h.slots)) {
        h.slots[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      return [
        h.slots[i] as T,
        (v: T | ((prev: T) => T)) => {
          h.slots[i] = typeof v === 'function' ? (v as (prev: T) => T)(h.slots[i] as T) : v;
        },
      ];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = { current: initial };
      return h.slots[i] as { current: T };
    },
    useMemo: <T,>(fn: () => T, deps: readonly unknown[]): T => {
      const i = h.memoCursor++;
      const prev = h.memoSlots[i];
      if (!prev || prev.deps.some((d, n) => !Object.is(d, deps[n]))) {
        h.memoSlots[i] = { value: fn(), deps };
      }
      return h.memoSlots[i]!.value as T;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T => {
      const i = h.callbackCursor++;
      const prev = h.callbackSlots[i];
      if (!prev || prev.deps.some((d, n) => !Object.is(d, deps[n]))) {
        h.callbackSlots[i] = { fn, deps };
      }
      return h.callbackSlots[i]!.fn as T;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = h.effectCursor++;
      const prev = h.lastDeps[i];
      const changed =
        !deps || !prev || deps.length !== prev.length || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        h.lastDeps[i] = deps;
        h.pending.push({ index: i, fn });
      }
    },
  };
});

import * as services from '../../services';
import { NotificationPollProvider } from '../layout/NotificationBell';

vi.mock('../../services', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchTrackseerrNotificationInbox: vi.fn(async () => ({ configured: true, items: [] })),
    fetchTrackseerrUnreadCount: vi.fn(async () => ({ configured: true, unread: 3 })),
    fetchLocalNotificationInbox: vi.fn(async () => ({ items: [], unread: 0 })),
    fetchLocalNotificationUnreadCount: vi.fn(async () => ({ unread: 1 })),
  };
});

function resetHooks(): void {
  for (const cleanup of h.cleanups) cleanup?.();
  h.slots.length = 0;
  h.cursor = 0;
  h.lastDeps.length = 0;
  h.effectCursor = 0;
  h.pending.length = 0;
  h.cleanups.length = 0;
  h.memoSlots.length = 0;
  h.memoCursor = 0;
  h.callbackSlots.length = 0;
  h.callbackCursor = 0;
}

function flushEffects(): void {
  const queue = h.pending.splice(0, h.pending.length);
  for (const item of queue) {
    h.cleanups[item.index]?.();
    const cleanup = item.fn();
    h.cleanups[item.index] = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

describe('NotificationPollProvider polling & visibility', () => {
  beforeEach(() => {
    resetHooks();
    vi.clearAllMocks();
  });

  afterEach(() => {
    resetHooks();
    vi.unstubAllGlobals();
  });

  it('polls once per adapter on mount and tick, pauses when hidden, and polls immediately on visibilitychange', async () => {
    let hidden = false;
    const listeners = new Map<string, Set<() => void>>();
    const intervalCallbacks: Array<() => void> = [];

    vi.stubGlobal('document', {
      get hidden() {
        return hidden;
      },
      addEventListener: (type: string, fn: () => void) => {
        const set = listeners.get(type) ?? new Set<() => void>();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      },
    });
    vi.stubGlobal('window', {
      setInterval: (fn: () => void) => {
        intervalCallbacks.push(fn);
        return intervalCallbacks.length;
      },
      clearInterval: vi.fn(),
    });

    // One provider (shared by both desktop and mobile NotificationBell mounts in Header)
    NotificationPollProvider({
      csrfToken: 'csrf',
      userId: 7,
      availableFeatures: new Set(['music']),
      children: null,
    });
    flushEffects();
    await Promise.resolve();

    expect(services.fetchLocalNotificationUnreadCount).toHaveBeenCalledTimes(1);
    expect(services.fetchTrackseerrUnreadCount).toHaveBeenCalledTimes(1);
    expect(intervalCallbacks).toHaveLength(1);

    // One interval tick while visible -> 1 more call per adapter
    intervalCallbacks[0]!();
    await Promise.resolve();
    expect(services.fetchLocalNotificationUnreadCount).toHaveBeenCalledTimes(2);
    expect(services.fetchTrackseerrUnreadCount).toHaveBeenCalledTimes(2);

    // Document becomes hidden -> interval ticks do NOT fetch
    hidden = true;
    intervalCallbacks[0]!();
    intervalCallbacks[0]!();
    await Promise.resolve();
    expect(services.fetchLocalNotificationUnreadCount).toHaveBeenCalledTimes(2);
    expect(services.fetchTrackseerrUnreadCount).toHaveBeenCalledTimes(2);

    // Document becomes visible again -> visibilitychange triggers immediate poll
    hidden = false;
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    await Promise.resolve();
    expect(services.fetchLocalNotificationUnreadCount).toHaveBeenCalledTimes(3);
    expect(services.fetchTrackseerrUnreadCount).toHaveBeenCalledTimes(3);
  });
});
