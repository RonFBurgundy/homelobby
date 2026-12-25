import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import type { DiscoverLayoutRowPref } from '@homelobby/shared';

type EffectFn = () => void | (() => void);

interface EffectSlot {
  deps?: ReadonlyArray<unknown>;
  cleanup?: void | (() => void);
}

const harness = vi.hoisted(() => {
  const state = {
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>,
    memos: [] as Array<{ deps: ReadonlyArray<unknown>; value: unknown }>,
    slots: [] as EffectSlot[],
    pending: [] as Array<() => void>,
    stateIdx: 0,
    refIdx: 0,
    memoIdx: 0,
    effIdx: 0,
    idCounter: 0,
    onStateChange: null as (() => void) | null,
  };
  return state;
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useId: () => {
      harness.idCounter += 1;
      return `test-id-${harness.idCounter}`;
    },
    useState: <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      const i = harness.stateIdx;
      harness.stateIdx += 1;
      if (!(i in harness.states)) {
        harness.states[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)): void => {
        const prev = harness.states[i] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          harness.states[i] = resolved;
          harness.onStateChange?.();
        }
      };
      return [harness.states[i] as T, setState];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = harness.refIdx;
      harness.refIdx += 1;
      harness.refs[i] ??= { current: initial };
      return harness.refs[i] as { current: T };
    },
    useMemo: <T,>(factory: () => T, deps: ReadonlyArray<unknown>): T => {
      const i = harness.memoIdx;
      harness.memoIdx += 1;
      const prev = harness.memos[i];
      if (prev && prev.deps.length === deps.length && prev.deps.every((d, k) => Object.is(d, deps[k]))) {
        return prev.value as T;
      }
      const value = factory();
      harness.memos[i] = { deps, value };
      return value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
    useEffect: (fn: EffectFn, deps: ReadonlyArray<unknown>): void => {
      const i = harness.effIdx;
      harness.effIdx += 1;
      const slot = (harness.slots[i] ??= {});
      const changed = !slot.deps || slot.deps.some((dep, k) => !Object.is(dep, deps[k]));
      if (!changed) return;
      harness.pending.push(() => {
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.deps = deps;
        slot.cleanup = fn();
      });
    },
  };
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const layoutMock = vi.hoisted(() => ({
  fetchDiscoverLayout: vi.fn<() => Promise<{ rows: DiscoverLayoutRowPref[] }>>(),
}));

vi.mock('../../services/accountApi', () => ({
  fetchDiscoverLayout: () => layoutMock.fetchDiscoverLayout(),
  saveDiscoverLayout: () => Promise.resolve({ rows: [] }),
}));

vi.mock('../../hooks/useFooterStats', () => ({
  useFooterStats: () => null,
}));

vi.mock('../../hooks/useUnifiedSearch', () => ({
  useUnifiedSearch: () => ({ active: false, submitNow: () => undefined }),
}));

vi.mock('../../hooks/useFocusedRow', () => ({
  useFocusedRow: () => ({ focusedKey: null, registerRowRef: () => undefined }),
}));

vi.mock('../../detail', () => ({
  DetailHost: () => null,
  createDefaultDetailRegistry: () => ({}),
  useDetailHost: () => ({ openDetail: () => undefined, closeDetail: () => undefined }),
}));

import { useState } from 'react';
import { createDiscoverRegistry, type DiscoverRowProvider } from '../../discover';
import { DiscoverView, type DiscoverViewProps } from '../views/DiscoverView';
import { ViewToolbar } from '../ui';
import { ALL_FEATURES } from './all-features';

function resetHarness(): void {
  harness.states = [];
  harness.refs = [];
  harness.memos = [];
  harness.slots = [];
  harness.pending = [];
  harness.stateIdx = 0;
  harness.refIdx = 0;
  harness.memoIdx = 0;
  harness.effIdx = 0;
  harness.idCounter = 0;
  harness.onStateChange = null;
}

function renderDiscoverOnce(props: DiscoverViewProps): ReactElement {
  let tree!: ReactElement;
  for (let pass = 0; pass < 10; pass += 1) {
    let dirtied = false;
    harness.onStateChange = () => {
      dirtied = true;
    };
    harness.stateIdx = 0;
    harness.refIdx = 0;
    harness.memoIdx = 0;
    harness.effIdx = 0;
    harness.idCounter = 0;
    harness.pending = [];
    tree = DiscoverView(props);
    const toRun = harness.pending;
    harness.pending = [];
    for (const run of toRun) run();
    harness.onStateChange = null;
    if (!dirtied) {
      break;
    }
  }
  return tree;
}

function unmountDiscover(): void {
  for (const slot of harness.slots) {
    if (typeof slot.cleanup === 'function') slot.cleanup();
    slot.cleanup = undefined;
    slot.deps = undefined;
  }
}

function isReactElement(node: ReactNode): node is ReactElement<Record<string, unknown>> {
  return typeof node === 'object' && node !== null && 'type' in node && 'props' in node;
}

function findToolbarRefreshing(node: ReactNode): boolean | undefined {
  if (!node || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') {
    return undefined;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findToolbarRefreshing(child);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (isReactElement(node)) {
    if (node.type === ViewToolbar && typeof node.props.refreshing === 'boolean') {
      return node.props.refreshing;
    }
    return findToolbarRefreshing(node.props.children as ReactNode);
  }
  return undefined;
}

function collectText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (isReactElement(node)) {
    const propsText = typeof node.props.title === 'string' ? node.props.title : '';
    const childrenText = collectText(node.props.children as ReactNode);
    return `${propsText} ${childrenText}`.trim();
  }
  return '';
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

const noop = (): void => undefined;

function createTimedProvider(
  id: string,
  order: number,
  rowKey: string,
  deferred: Deferred<readonly string[]>,
  applyLog: string[],
  rejectedLog: unknown[] = [],
): DiscoverRowProvider {
  return {
    id,
    order,
    useProvider() {
      const [rows, setRows] = useState<readonly string[]>([]);
      return {
        load: {
          start: () => deferred.promise,
          apply: (result) => {
            applyLog.push(id);
            if (result.status === 'fulfilled') {
              setRows(result.value as readonly string[]);
            } else {
              rejectedLog.push(result.reason);
            }
          },
        },
        configured: rows.length > 0,
        buildRows: () =>
          rows.map((title) => ({
            key: rowKey,
            title,
            render: () => <section key={rowKey}>{`ROW:${title}`}</section>,
          })),
      };
    },
    filters: [],
  };
}

describe('DiscoverView progressive row rendering', () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    unmountDiscover();
    vi.clearAllMocks();
  });

  it('applies and renders fast provider rows before slow providers settle', async () => {
    const fastDeferred = createDeferred<readonly string[]>();
    const slowDeferred = createDeferred<readonly string[]>();
    const layoutDeferred = createDeferred<{ rows: DiscoverLayoutRowPref[] }>();
    layoutMock.fetchDiscoverLayout.mockReturnValueOnce(layoutDeferred.promise);

    const applyLog: string[] = [];
    const registry = createDiscoverRegistry();
    registry.register(createTimedProvider('fast', 10, 'fast_row', fastDeferred, applyLog));
    registry.register(createTimedProvider('slow', 20, 'slow_row', slowDeferred, applyLog));

    const props: DiscoverViewProps = {
      active: true,
      isAdmin: false,
      csrfToken: null,
      userId: 1,
      onNavigate: noop,
      availableFeatures: ALL_FEATURES,
      registry,
    };

    let tree = renderDiscoverOnce(props);
    expect(findToolbarRefreshing(tree)).toBe(true);
    expect(collectText(tree)).toContain('Loading Discover feed…');
    expect(applyLog).toEqual([]);

    // Resolve only the fast provider: its row should apply and render immediately.
    fastDeferred.resolve(['Fast Row']);
    await flushMicrotasks();
    expect(applyLog).toEqual(['fast']);

    tree = renderDiscoverOnce(props);
    const fastText = collectText(tree);
    expect(fastText).toContain('ROW:Fast Row');
    expect(fastText).not.toContain('Loading Discover feed…');
    expect(fastText).not.toContain('ROW:Slow Row');
    expect(findToolbarRefreshing(tree)).toBe(true);

    // Resolve layout while slow provider is still pending: refreshing remains true.
    layoutDeferred.resolve({ rows: [] });
    await flushMicrotasks();
    tree = renderDiscoverOnce(props);
    expect(findToolbarRefreshing(tree)).toBe(true);

    // Resolve the slow provider: its row renders and loading finishes.
    slowDeferred.resolve(['Slow Row']);
    await flushMicrotasks();
    expect(applyLog).toEqual(['fast', 'slow']);

    tree = renderDiscoverOnce(props);
    const fullText = collectText(tree);
    expect(fullText).toContain('ROW:Fast Row');
    expect(fullText).toContain('ROW:Slow Row');
    expect(findToolbarRefreshing(tree)).toBe(false);
  });

  it('settles loading even when a provider rejects', async () => {
    const fastDeferred = createDeferred<readonly string[]>();
    const slowDeferred = createDeferred<readonly string[]>();
    const layoutDeferred = createDeferred<{ rows: DiscoverLayoutRowPref[] }>();
    layoutMock.fetchDiscoverLayout.mockReturnValueOnce(layoutDeferred.promise);

    const applyLog: string[] = [];
    const rejectedLog: unknown[] = [];
    const registry = createDiscoverRegistry();
    registry.register(createTimedProvider('fast', 10, 'fast_row', fastDeferred, applyLog));
    registry.register(createTimedProvider('slow', 20, 'slow_row', slowDeferred, applyLog, rejectedLog));

    const props: DiscoverViewProps = {
      active: true,
      isAdmin: false,
      csrfToken: null,
      userId: 1,
      onNavigate: noop,
      availableFeatures: ALL_FEATURES,
      registry,
    };

    let tree = renderDiscoverOnce(props);
    expect(findToolbarRefreshing(tree)).toBe(true);

    const boom = new Error('provider failed');
    slowDeferred.reject(boom);
    await flushMicrotasks();
    expect(applyLog).toEqual(['slow']);
    expect(rejectedLog).toEqual([boom]);

    fastDeferred.resolve(['Fast Row']);
    layoutDeferred.resolve({ rows: [] });
    await flushMicrotasks();

    tree = renderDiscoverOnce(props);
    expect(collectText(tree)).toContain('ROW:Fast Row');
    expect(findToolbarRefreshing(tree)).toBe(false);
  });

  it('ignores late settlements after unmount', async () => {
    const fastDeferred = createDeferred<readonly string[]>();
    const slowDeferred = createDeferred<readonly string[]>();
    const layoutDeferred = createDeferred<{ rows: DiscoverLayoutRowPref[] }>();
    layoutMock.fetchDiscoverLayout.mockReturnValueOnce(layoutDeferred.promise);

    const applyLog: string[] = [];
    const stateChanges: number[] = [];
    const registry = createDiscoverRegistry();
    registry.register(createTimedProvider('fast', 10, 'fast_row', fastDeferred, applyLog));
    registry.register(createTimedProvider('slow', 20, 'slow_row', slowDeferred, applyLog));

    renderDiscoverOnce({
      active: true,
      isAdmin: false,
      csrfToken: null,
      userId: 1,
      onNavigate: noop,
      availableFeatures: ALL_FEATURES,
      registry,
    });

    unmountDiscover();
    harness.onStateChange = () => stateChanges.push(1);

    fastDeferred.resolve(['Fast Row']);
    slowDeferred.resolve(['Slow Row']);
    layoutDeferred.resolve({ rows: [] });
    await flushMicrotasks();

    expect(applyLog).toEqual([]);
    expect(stateChanges).toEqual([]);
  });

  it('lays out declared-slot skeletons in final order so a fast lower row never jumps above a slow upper row', async () => {
    const slowUpper = createDeferred<readonly string[]>();
    const fastLower = createDeferred<readonly string[]>();
    const layoutDeferred = createDeferred<{ rows: DiscoverLayoutRowPref[] }>();
    layoutMock.fetchDiscoverLayout.mockReturnValueOnce(layoutDeferred.promise);

    const applyLog: string[] = [];
    const registry = createDiscoverRegistry();
    registry.register({
      ...createTimedProvider('upper', 10, 'upper_row', slowUpper, applyLog),
      declaredSlots: [{ key: 'upper_row', title: 'Upper Row', density: 'poster' }],
    });
    registry.register({
      ...createTimedProvider('lower', 20, 'lower_row', fastLower, applyLog),
      declaredSlots: [{ key: 'lower_row', title: 'Lower Row', density: 'wide' }],
    });

    const props: DiscoverViewProps = {
      active: true,
      isAdmin: false,
      csrfToken: null,
      userId: 99,
      onNavigate: noop,
      availableFeatures: ALL_FEATURES,
      registry,
    };

    // First paint: both skeletons rendered in final order (Upper before Lower), no generic spinner.
    let tree = renderDiscoverOnce(props);
    let text = collectText(tree);
    expect(text).not.toContain('Loading Discover feed…');
    expect(text).toContain('Upper Row');
    expect(text).toContain('Lower Row');
    expect(text.indexOf('Upper Row')).toBeLessThan(text.indexOf('Lower Row'));

    // Fast lower provider resolves first: Lower replaces its own skeleton BELOW Upper's pending skeleton.
    fastLower.resolve(['Lower Row']);
    await flushMicrotasks();
    tree = renderDiscoverOnce(props);
    text = collectText(tree);
    expect(text).toContain('Upper Row');
    expect(text).toContain('ROW:Lower Row');
    expect(text.indexOf('Upper Row')).toBeLessThan(text.indexOf('ROW:Lower Row'));

    // Slow upper provider resolves empty: its skeleton collapses cleanly and Lower remains visible.
    slowUpper.resolve([]);
    layoutDeferred.resolve({ rows: [] });
    await flushMicrotasks();
    tree = renderDiscoverOnce(props);
    text = collectText(tree);
    expect(text).not.toContain('Upper Row');
    expect(text).toContain('ROW:Lower Row');
    expect(findToolbarRefreshing(tree)).toBe(false);
  });

  it('omits likelyPresent: false slots on a cold first paint so server-wide rows do not shift when empty', async () => {
    const optionalUpper = createDeferred<readonly string[]>();
    const serverWideLower = createDeferred<readonly string[]>();
    const layoutDeferred = createDeferred<{ rows: DiscoverLayoutRowPref[] }>();
    layoutMock.fetchDiscoverLayout.mockReturnValueOnce(layoutDeferred.promise);

    const applyLog: string[] = [];
    const registry = createDiscoverRegistry();
    registry.register({
      ...createTimedProvider('watchlist', 20, 'seerr_watchlist', optionalUpper, applyLog),
      declaredSlots: [
        { key: 'seerr_watchlist', title: 'Your watchlist', density: 'poster', likelyPresent: false },
      ],
    });
    registry.register({
      ...createTimedProvider('seerr', 30, 'trending_movies', serverWideLower, applyLog),
      declaredSlots: [
        { key: 'trending_movies', title: 'Trending movies', density: 'poster', likelyPresent: true },
      ],
    });

    const props: DiscoverViewProps = {
      active: true,
      isAdmin: false,
      csrfToken: null,
      userId: 100,
      onNavigate: noop,
      availableFeatures: ALL_FEATURES,
      registry,
    };

    // Cold first paint: optional per-user slot is omitted, server-wide slot reserves its place.
    let tree = renderDiscoverOnce(props);
    let text = collectText(tree);
    expect(text).not.toContain('Your watchlist');
    expect(text).toContain('Trending movies');

    // Optional slot resolves empty; Trending movies stays unaffected.
    optionalUpper.resolve([]);
    serverWideLower.resolve(['Trending movies']);
    layoutDeferred.resolve({ rows: [] });
    await flushMicrotasks();

    tree = renderDiscoverOnce(props);
    text = collectText(tree);
    expect(text).not.toContain('Your watchlist');
    expect(text).toContain('ROW:Trending movies');
    expect(findToolbarRefreshing(tree)).toBe(false);
  });
});
