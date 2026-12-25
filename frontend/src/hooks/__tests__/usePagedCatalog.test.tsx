import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  effectCursor: 0,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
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
      const changed = !prev || !deps || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        h.lastDeps[i] = deps;
        h.pending.push({ index: i, fn });
      }
    },
  };
});

import {
  appendUnique,
  fetchWithSignal,
  isAbortError,
  messageOf,
  usePagedCatalog,
  type CatalogPage,
  type CatalogPageRequest,
  type UsePagedCatalogOptions,
  type UsePagedCatalogResult,
} from '../usePagedCatalog';

interface Item {
  readonly id: string;
}

interface CursorPage extends CatalogPage<Item> {
  readonly nextOffset: number | null;
}

function renderCatalog<T, R extends CatalogPage<T>>(
  options: UsePagedCatalogOptions<T, R>,
): UsePagedCatalogResult<T> {
  h.cursor = 0;
  h.effectCursor = 0;
  h.callbackCursor = 0;
  const out = usePagedCatalog(options);
  const run = h.pending.splice(0);
  for (const effect of run) {
    h.cleanups[effect.index]?.();
    const cleanup = effect.fn();
    h.cleanups[effect.index] = typeof cleanup === 'function' ? cleanup : undefined;
  }
  return out;
}

function unmountCatalog(): void {
  for (let i = 0; i < h.cleanups.length; i++) {
    h.cleanups[i]?.();
    h.cleanups[i] = undefined;
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function resetHarness(): void {
  h.slots.length = 0;
  h.cursor = 0;
  h.lastDeps.length = 0;
  h.effectCursor = 0;
  h.pending.length = 0;
  h.cleanups.length = 0;
  h.callbackSlots.length = 0;
  h.callbackCursor = 0;
}

describe('appendUnique', () => {
  it('drops incoming items whose key is already present, keeping order', () => {
    const prev = [{ id: 'a' }, { id: 'b' }];
    const next = appendUnique(prev, [{ id: 'b' }, { id: 'c' }], (item) => item.id);
    expect(next.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(prev).toHaveLength(2);
  });
});

describe('error helpers', () => {
  it('recognises AbortError only', () => {
    expect(isAbortError(new DOMException('x', 'AbortError'))).toBe(true);
    expect(isAbortError(new Error('x'))).toBe(false);
    expect(isAbortError('AbortError')).toBe(false);
  });

  it('uses the error message, else the fallback', () => {
    expect(messageOf(new Error('boom'), 'fallback')).toBe('boom');
    expect(messageOf('boom', 'fallback')).toBe('fallback');
  });
});

describe('fetchWithSignal', () => {
  it('passes the abort signal and keeps the caller init', async () => {
    const spy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', spy);
    try {
      const controller = new AbortController();
      await fetchWithSignal(controller.signal)('/api/x', { method: 'GET' });
      expect(spy).toHaveBeenCalledWith('/api/x', { method: 'GET', signal: controller.signal });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('usePagedCatalog initial state', () => {
  beforeEach(resetHarness);

  it('starts empty and unconfigured before any page has loaded', () => {
    let result: UsePagedCatalogResult<Item> | undefined;
    function Probe(): null {
      result = usePagedCatalog<Item, { items: Item[]; configured: boolean }>({
        fetchPage: async () => ({ items: [], configured: true }),
        query: 'x',
        debounceMs: 300,
        getKey: (item) => item.id,
        loadError: 'e',
        loadMoreError: 'm',
      });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect(result).toMatchObject({
      items: [],
      configured: null,
      hasMore: false,
      error: null,
      page: 0,
      cursor: null,
      loadingMore: false,
      debouncedQuery: '',
    });
  });
});

describe('usePagedCatalog cursor, enabled, initial seed and concurrency', () => {
  beforeEach(resetHarness);
  afterEach(() => {
    unmountCatalog();
    vi.useRealTimers();
  });

  it('passes null cursor on page 0 and forwards getNextCursor on loadMore, resetting on refresh', async () => {
    const requests: CatalogPageRequest[] = [];
    const fetchPage = vi.fn(async (req: CatalogPageRequest): Promise<CursorPage> => {
      requests.push(req);
      if (req.page === 0) {
        return {
          items: [{ id: req.query === '' ? 'a' : 'r' }],
          configured: true,
          hasMore: true,
          nextOffset: 25,
        };
      }
      return {
        items: [{ id: 'b' }],
        configured: true,
        hasMore: true,
        nextOffset: 50,
      };
    });

    const opts = (refreshKey = 0): UsePagedCatalogOptions<Item, CursorPage> => ({
      fetchPage,
      query: '',
      debounceMs: 280,
      refreshKey,
      getKey: (item) => item.id,
      loadError: 'e',
      loadMoreError: 'm',
      getNextCursor: (res) => res.nextOffset,
    });

    renderCatalog(opts(0));
    await flush();
    const afterPage0 = renderCatalog(opts(0));
    expect(requests[0]?.cursor).toBeNull();
    expect(afterPage0.cursor).toBe(25);
    expect(afterPage0.items).toEqual([{ id: 'a' }]);

    afterPage0.loadMore();
    await flush();
    const afterPage1 = renderCatalog(opts(0));
    expect(requests[1]?.page).toBe(1);
    expect(requests[1]?.cursor).toBe(25);
    expect(afterPage1.cursor).toBe(50);
    expect(afterPage1.items).toEqual([{ id: 'a' }, { id: 'b' }]);

    renderCatalog(opts(1));
    await flush();
    const afterRefresh = renderCatalog(opts(1));
    expect(requests[2]?.page).toBe(0);
    expect(requests[2]?.cursor).toBeNull();
    expect(afterRefresh.cursor).toBe(25);
  });

  it('never fetches when enabled is false, fetches when flipped to true, and aborts when disabled', async () => {
    let resolvePage0!: (value: CursorPage) => void;
    let capturedSignal: AbortSignal | undefined;
    const fetchPage = vi.fn((req: CatalogPageRequest) => {
      capturedSignal = req.signal;
      return new Promise<CursorPage>((resolve) => {
        resolvePage0 = resolve;
      });
    });

    const opts = (enabled: boolean): UsePagedCatalogOptions<Item, CursorPage> => ({
      fetchPage,
      query: '',
      debounceMs: 280,
      getKey: (item) => item.id,
      loadError: 'e',
      loadMoreError: 'm',
      getNextCursor: (res) => res.nextOffset,
      enabled,
    });

    const disabled = renderCatalog(opts(false));
    expect(fetchPage).not.toHaveBeenCalled();
    expect(disabled.loading).toBe(false);

    renderCatalog(opts(true));
    expect(fetchPage).toHaveBeenCalledTimes(1);
    const loadingState = renderCatalog(opts(true));
    expect(loadingState.loading).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    const aborted = renderCatalog(opts(false));
    expect(capturedSignal?.aborted).toBe(true);
    expect(aborted.loading).toBe(false);
    expect(aborted.loadingMore).toBe(false);

    resolvePage0({ items: [{ id: 'late' }], configured: true, hasMore: false, nextOffset: null });
    await flush();
    const afterLateResolve = renderCatalog(opts(false));
    expect(afterLateResolve.items).toEqual([]);
    expect(afterLateResolve.loading).toBe(false);
  });

  it('skips empty query when allowEmptyQuery is false and fetches once debounced query is non-empty', async () => {
    vi.useFakeTimers();
    const fetchPage = vi.fn(async (req: CatalogPageRequest): Promise<CursorPage> => ({
      items: [{ id: req.query }],
      configured: true,
      hasMore: false,
      nextOffset: null,
    }));

    const opts = (query: string): UsePagedCatalogOptions<Item, CursorPage> => ({
      fetchPage,
      query,
      debounceMs: 280,
      trimQuery: true,
      getKey: (item) => item.id,
      loadError: 'e',
      loadMoreError: 'm',
      allowEmptyQuery: false,
    });

    const initial = renderCatalog(opts('   '));
    expect(initial.loading).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    renderCatalog(opts('   '));
    expect(fetchPage).not.toHaveBeenCalled();

    renderCatalog(opts('dune'));
    await vi.advanceTimersByTimeAsync(280);
    renderCatalog(opts('dune'));
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage.mock.calls[0]?.[0].query).toBe('dune');
  });

  it('seeds initial state with loading false, refreshes quietly, and ignores loadMore during page-0 or concurrent loadMore', async () => {
    let resolvePage0!: (value: CursorPage) => void;
    let resolvePage1!: (value: CursorPage) => void;
    const fetchPage = vi.fn((req: CatalogPageRequest) => {
      if (req.page === 0) {
        return new Promise<CursorPage>((resolve) => {
          resolvePage0 = resolve;
        });
      }
      return new Promise<CursorPage>((resolve) => {
        resolvePage1 = resolve;
      });
    });

    const initial = {
      items: [{ id: 'seed' }],
      configured: true,
      hasMore: true,
      cursor: 20,
      query: ' dune ',
    };

    const opts: UsePagedCatalogOptions<Item, CursorPage> = {
      fetchPage,
      query: ' dune ',
      debounceMs: 280,
      trimQuery: true,
      getKey: (item) => item.id,
      loadError: 'e',
      loadMoreError: 'm',
      getNextCursor: (res) => res.nextOffset,
      initial,
    };

    // First render (before effects trigger re-render) has seeded items and loading false.
    h.cursor = 0;
    h.effectCursor = 0;
    h.callbackCursor = 0;
    const firstRender = usePagedCatalog(opts);
    expect(firstRender.items).toEqual([{ id: 'seed' }]);
    expect(firstRender.configured).toBe(true);
    expect(firstRender.hasMore).toBe(true);
    expect(firstRender.cursor).toBe(20);
    expect(firstRender.debouncedQuery).toBe('dune');
    expect(firstRender.loading).toBe(false);
    expect(firstRender.loadingMore).toBe(false);

    // Run pending mount effects: page-0 quiet refresh starts without clearing seeded items.
    const run = h.pending.splice(0);
    for (const effect of run) {
      h.cleanups[effect.index]?.();
      const cleanup = effect.fn();
      h.cleanups[effect.index] = typeof cleanup === 'function' ? cleanup : undefined;
    }

    const duringPage0 = renderCatalog(opts);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(duringPage0.items).toEqual([{ id: 'seed' }]);
    expect(duringPage0.loading).toBe(true);
    expect(duringPage0.loadingMore).toBe(false);

    // loadMore during page-0 load is ignored.
    duringPage0.loadMore();
    expect(fetchPage).toHaveBeenCalledTimes(1);

    // Refresh fetch resolves and replaces seeded items.
    resolvePage0({ items: [{ id: 'fresh' }], configured: true, hasMore: true, nextOffset: 10 });
    await flush();
    const afterPage0 = renderCatalog(opts);
    expect(afterPage0.items).toEqual([{ id: 'fresh' }]);
    expect(afterPage0.cursor).toBe(10);
    expect(afterPage0.loading).toBe(false);
    expect(afterPage0.loadingMore).toBe(false);

    // Start loadMore, then try a second concurrent loadMore (both same-tick and after re-render).
    afterPage0.loadMore();
    afterPage0.loadMore();
    expect(fetchPage).toHaveBeenCalledTimes(2);

    const duringLoadMore = renderCatalog(opts);
    expect(duringLoadMore.loading).toBe(true);
    expect(duringLoadMore.loadingMore).toBe(true);
    duringLoadMore.loadMore();
    expect(fetchPage).toHaveBeenCalledTimes(2);

    resolvePage1({ items: [{ id: 'more' }], configured: true, hasMore: false, nextOffset: null });
    await flush();
    const afterLoadMore = renderCatalog(opts);
    expect(afterLoadMore.items).toEqual([{ id: 'fresh' }, { id: 'more' }]);
    expect(afterLoadMore.loading).toBe(false);
    expect(afterLoadMore.loadingMore).toBe(false);
    expect(afterLoadMore.hasMore).toBe(false);

    // loadMore when hasMore is false is ignored.
    afterLoadMore.loadMore();
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });
});
