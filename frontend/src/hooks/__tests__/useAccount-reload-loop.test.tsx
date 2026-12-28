import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context, ReactElement, ReactNode } from 'react';
import type { AccountSummaryResponse, EreaderSettingsResponse } from '@homelobby/shared';

interface HookInstance {
  slots: unknown[];
  cursor: number;
  lastEffectDeps: Array<readonly unknown[] | undefined>;
  effectCursor: number;
  pendingEffects: Array<{ index: number; fn: () => void | (() => void) }>;
  cleanups: Array<(() => void) | undefined>;
  callbackSlots: Array<{ fn: unknown; deps: readonly unknown[] }>;
  callbackCursor: number;
  memoSlots: Array<{ value: unknown; deps: readonly unknown[] }>;
  memoCursor: number;
}

function createInstance(): HookInstance {
  return {
    slots: [],
    cursor: 0,
    lastEffectDeps: [],
    effectCursor: 0,
    pendingEffects: [],
    cleanups: [],
    callbackSlots: [],
    callbackCursor: 0,
    memoSlots: [],
    memoCursor: 0,
  };
}

const runtime = vi.hoisted(() => ({
  active: null as HookInstance | null,
  contexts: new Map<unknown, unknown>(),
  scheduleRender: null as (() => void) | null,
}));

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((d, i) => !Object.is(d, prev[i]));
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (v: T | ((prev: T) => T)) => void] => {
      const inst = runtime.active!;
      const i = inst.cursor++;
      if (!(i in inst.slots)) {
        inst.slots[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (v: T | ((prev: T) => T)): void => {
        const prev = inst.slots[i] as T;
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        if (!Object.is(prev, next)) {
          inst.slots[i] = next;
          runtime.scheduleRender?.();
        }
      };
      return [inst.slots[i] as T, setter];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const inst = runtime.active!;
      const i = inst.cursor++;
      if (!(i in inst.slots)) inst.slots[i] = { current: initial };
      return inst.slots[i] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T => {
      const inst = runtime.active!;
      const i = inst.callbackCursor++;
      const prev = inst.callbackSlots[i];
      if (!prev || depsChanged(prev.deps, deps)) {
        inst.callbackSlots[i] = { fn, deps };
      }
      return inst.callbackSlots[i]!.fn as T;
    },
    useMemo: <T,>(fn: () => T, deps: readonly unknown[]): T => {
      const inst = runtime.active!;
      const i = inst.memoCursor++;
      const prev = inst.memoSlots[i];
      if (!prev || depsChanged(prev.deps, deps)) {
        inst.memoSlots[i] = { value: fn(), deps };
      }
      return inst.memoSlots[i]!.value as T;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]): void => {
      const inst = runtime.active!;
      const i = inst.effectCursor++;
      const prev = inst.lastEffectDeps[i];
      if (depsChanged(prev, deps)) {
        inst.lastEffectDeps[i] = deps;
        inst.pendingEffects.push({ index: i, fn });
      }
    },
    useContext: <T,>(ctx: Context<T>): T => {
      if (runtime.contexts.has(ctx)) {
        return runtime.contexts.get(ctx) as T;
      }
      return (ctx as unknown as { _currentValue: T })._currentValue;
    },
  };
});

const fetchAccountSummaryMock = vi.fn<() => Promise<AccountSummaryResponse>>();
const fetchEreaderSettingsMock = vi.fn<() => Promise<EreaderSettingsResponse>>();

vi.mock('../../services', async () => {
  const actual = await vi.importActual<typeof import('../../services')>('../../services');
  return {
    ...actual,
    fetchAccountSummary: () => fetchAccountSummaryMock(),
    fetchEreaderSettings: () => fetchEreaderSettingsMock(),
  };
});

import { TitleActionsProvider } from '../../actions/TitleActionsProvider';
import { useAccount, type UseAccountResult } from '../useAccount';

const MINIMAL_SUMMARY: AccountSummaryResponse = {
  user: { id: 1, plexId: 'p1', username: 'alice', email: null, thumb: null, role: 'user' },
  integrations: {},
  quotas: [],
};

function runInstance<T>(inst: HookInstance, fn: () => T): T {
  inst.cursor = 0;
  inst.effectCursor = 0;
  inst.callbackCursor = 0;
  inst.memoCursor = 0;
  runtime.active = inst;
  try {
    return fn();
  } finally {
    runtime.active = null;
  }
}

function flushEffects(inst: HookInstance): void {
  const queue = inst.pendingEffects.splice(0);
  for (const item of queue) {
    inst.cleanups[item.index]?.();
    const cleanup = item.fn();
    inst.cleanups[item.index] = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

function unmountInstance(inst: HookInstance): void {
  for (const cleanup of inst.cleanups) {
    cleanup?.();
  }
}

interface ProviderElementProps {
  readonly value?: unknown;
}

function extractProviderContext(el: ReactElement): { ctx: unknown; value: unknown } | null {
  const typeObj = el.type as unknown as { _context?: unknown } | null;
  if (typeof typeObj === 'object' && typeObj !== null && '_context' in typeObj) {
    return { ctx: typeObj._context, value: (el.props as ProviderElementProps).value };
  }
  return null;
}

function mountHook(withProvider: boolean): {
  result: { current: UseAccountResult };
  unmount: () => void;
} {
  const providerInst = createInstance();
  const hookInst = createInstance();
  const result = {} as { current: UseAccountResult };
  let unmounted = false;
  let renderQueued = false;

  const renderTree = (): void => {
    if (unmounted) return;
    renderQueued = false;
    runtime.contexts.clear();

    if (withProvider) {
      const el = runInstance(providerInst, () =>
        TitleActionsProvider({
          csrfToken: 'csrf',
          userId: 1,
          isAdmin: false,
          navigate: () => {},
          skipFetch: true,
          children: null as ReactNode,
        }),
      );
      const provided = extractProviderContext(el);
      if (provided) {
        runtime.contexts.set(provided.ctx, provided.value);
      }
    }

    result.current = runInstance(hookInst, () =>
      useAccount('csrf', 1, true, { loadEreaders: true }),
    );

    if (withProvider) {
      flushEffects(providerInst);
    }
    flushEffects(hookInst);
  };

  runtime.scheduleRender = () => {
    if (unmounted || renderQueued) return;
    renderQueued = true;
    setTimeout(() => {
      renderTree();
    }, 0);
  };

  renderTree();

  return {
    result,
    unmount: () => {
      unmounted = true;
      runtime.scheduleRender = null;
      runtime.contexts.clear();
      unmountInstance(hookInst);
      if (withProvider) {
        unmountInstance(providerInst);
      }
    },
  };
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForLoaded(result: { current: UseAccountResult }): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (!result.current.loading && result.current.summary !== null) {
      return;
    }
    await wait(5);
  }
  throw new Error('Timed out waiting for useAccount to finish loading');
}

describe('useAccount reload loop regression', () => {
  beforeEach(() => {
    fetchAccountSummaryMock.mockReset();
    fetchEreaderSettingsMock.mockReset();
    fetchAccountSummaryMock.mockImplementation(async () => ({ ...MINIMAL_SUMMARY }));
    fetchEreaderSettingsMock.mockImplementation(async () => ({
      smtpConfigured: true,
      devices: [],
    }));
  });

  afterEach(() => {
    runtime.contexts.clear();
    runtime.scheduleRender = null;
  });

  it('loads summary and e-reader settings exactly once inside TitleActionsProvider', async () => {
    const { result, unmount } = mountHook(true);
    try {
      await waitForLoaded(result);
      await wait(200);
      expect(fetchAccountSummaryMock).toHaveBeenCalledTimes(1);
      expect(fetchEreaderSettingsMock).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });

  it('adds exactly one more call to each when reload() is invoked', async () => {
    const { result, unmount } = mountHook(true);
    try {
      await waitForLoaded(result);
      expect(fetchAccountSummaryMock).toHaveBeenCalledTimes(1);
      expect(fetchEreaderSettingsMock).toHaveBeenCalledTimes(1);

      await result.current.reload();
      await wait(50);

      expect(fetchAccountSummaryMock).toHaveBeenCalledTimes(2);
      expect(fetchEreaderSettingsMock).toHaveBeenCalledTimes(2);
    } finally {
      unmount();
    }
  });

  it('loads once when rendered without TitleActionsProvider', async () => {
    const { result, unmount } = mountHook(false);
    try {
      await waitForLoaded(result);
      await wait(100);
      expect(fetchAccountSummaryMock).toHaveBeenCalledTimes(1);
      expect(fetchEreaderSettingsMock).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });
});
