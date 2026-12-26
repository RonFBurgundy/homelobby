import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaBackendInfo, QuotaGroup, SeerrMediaItem, WatchlistResponse } from '@homelobby/shared';

type EffectFn = () => void | (() => void);

interface EffectSlot {
  deps?: ReadonlyArray<unknown>;
  cleanup?: void | (() => void);
}

const harness = vi.hoisted(() => ({
  states: [] as unknown[],
  refs: [] as Array<{ current: unknown }>,
  memos: [] as Array<{ deps: ReadonlyArray<unknown>; value: unknown }>,
  callbacks: [] as Array<{ deps: ReadonlyArray<unknown>; fn: unknown }>,
  slots: [] as EffectSlot[],
  pending: [] as Array<() => void>,
  stateIdx: 0,
  refIdx: 0,
  memoIdx: 0,
  cbIdx: 0,
  effIdx: 0,
  idCounter: 0,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useId: () => {
      harness.idCounter += 1;
      return `wl-test-id-${harness.idCounter}`;
    },
    useState: <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      const i = harness.stateIdx;
      harness.stateIdx += 1;
      if (!(i in harness.states)) {
        harness.states[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)): void => {
        const prev = harness.states[i] as T;
        harness.states[i] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [harness.states[i] as T, setState];
    },
    useReducer: <S, A>(
      reducer: (state: S, action: A) => S,
      initialState: S,
    ): [S, (action: A) => void] => {
      const i = harness.stateIdx;
      harness.stateIdx += 1;
      if (!(i in harness.states)) {
        harness.states[i] = initialState;
      }
      const dispatch = (action: A): void => {
        harness.states[i] = reducer(harness.states[i] as S, action);
      };
      return [harness.states[i] as S, dispatch];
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
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: ReadonlyArray<unknown>): T => {
      const i = harness.cbIdx;
      harness.cbIdx += 1;
      const prev = harness.callbacks[i];
      if (prev && prev.deps.length === deps.length && prev.deps.every((d, k) => Object.is(d, deps[k]))) {
        return prev.fn as T;
      }
      harness.callbacks[i] = { deps, fn };
      return fn;
    },
    useEffect: (fn: EffectFn, deps?: ReadonlyArray<unknown>): void => {
      const i = harness.effIdx;
      harness.effIdx += 1;
      const slot = (harness.slots[i] ??= {});
      const changed = !slot.deps || !deps || deps.some((dep, k) => !Object.is(dep, deps[k]));
      if (!changed) return;
      harness.pending.push(() => {
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.deps = deps;
        slot.cleanup = fn();
      });
    },
  };
});

import { useEffect } from 'react';
import { FeaturesProvider } from '../../features';
import { MediaPosterCard } from '../../components/media/MediaPosterCard';
import { ToastProvider, useToast } from '../../components/ui';
import { buildWatchlistRows, useWatchlistRow, type WatchlistRowState } from '../../discover/providers/watchlist';
import { addToWatchlist, removeFromWatchlist } from '../../services';
import {
  TitleActionsProvider,
  createDefaultTitleActionRegistry,
  mediaAdapter,
  seerrMediaActionTarget,
  useTitleActions,
  type TitleActionItem,
} from '../index';
import { runTitleAction } from '../renderers/actionHelpers';
import { makeTestContext } from './__fixtures__/context';

const BACKEND = (): MediaBackendInfo => ({
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
  viewer: { request4kMovie: true, request4kTv: true },
});

const ITEM: SeerrMediaItem = {
  id: 603,
  mediaType: 'movie',
  title: 'The Matrix',
  overview: '',
  releaseDate: '1999-03-31',
  posterUrl: null,
  voteAverage: 8.2,
  status: 'unknown',
};

const DETAIL = {
  id: 603,
  mediaType: 'movie' as const,
  title: 'The Matrix',
  tagline: null,
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: null,
  runtime: null,
  voteAverage: null,
  genres: [],
  status: 'unknown' as const,
  status4k: 'unknown' as const,
  releaseStatus: null,
  seasons: [],
  trailerUrl: null,
};

function watchlistApi(on: boolean) {
  return { has: vi.fn(() => on), isBusy: vi.fn(() => false), toggle: vi.fn(async () => undefined) };
}

describe('watchlist save action', () => {
  it('exists in the title window tool row regardless of media backend watchlist capability or absence', () => {
    const registry = createDefaultTitleActionRegistry();
    const target = seerrMediaActionTarget(DETAIL);

    const withoutCap = makeTestContext({ mediaBackend: BACKEND() });
    const [saveWithoutCap] = registry.resolve(target, 'window', withoutCap).filter((i) => i.id === 'save');
    expect(saveWithoutCap?.label).toBe('Add to watchlist');

    const withoutBackend = makeTestContext({ mediaBackend: null });
    const [saveWithoutBackend] = registry.resolve(target, 'window', withoutBackend).filter((i) => i.id === 'save');
    expect(saveWithoutBackend?.label).toBe('Add to watchlist');

    const withCap = makeTestContext({ mediaBackend: BACKEND() });
    const [save] = registry.resolve(target, 'window', withCap).filter((i) => i.id === 'save');
    expect(save?.label).toBe('Add to watchlist');

    const windowIds = (ctx: typeof withCap): string[] =>
      mediaAdapter.resolve(target, ctx).filter((i) => i.surfaces.includes('window')).map((i) => i.id);
    expect(windowIds(withCap)).toContain('save');
    expect(windowIds(withoutCap)).toContain('save');
    expect(windowIds(withoutBackend)).toContain('save');
  });

  it('toggles through the watchlist api: add when absent, remove when present, passing title and showing a toast', async () => {
    const add = watchlistApi(false);
    const [addItem] = mediaAdapter
      .resolve(seerrMediaActionTarget(DETAIL), makeTestContext({ mediaBackend: BACKEND(), watchlist: add }))
      .filter((i) => i.id === 'save');
    await addItem?.onRun?.();
    expect(add.toggle).toHaveBeenCalledWith('movie', 603, 'The Matrix');

    const remove = watchlistApi(true);
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    const [removeItem] = mediaAdapter
      .resolve(seerrMediaActionTarget(DETAIL), makeTestContext({ mediaBackend: BACKEND(), watchlist: remove, toast }))
      .filter((i) => i.id === 'save');
    expect(removeItem).toMatchObject({ label: 'On watchlist', active: true });
    await removeItem?.onRun?.();
    expect(remove.toggle).toHaveBeenCalledWith('movie', 603, 'The Matrix');
    expect(toast.success).toHaveBeenCalledWith('Removed from watchlist.');
  });

  it('writes through POST and DELETE /api/watchlist with the CSRF token and optional title', async () => {
    const ok = (): Response => new Response(JSON.stringify({ ok: true }), { status: 200 });
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => ok());
    await addToWatchlist({ tmdbId: 603, mediaType: 'movie', title: 'The Matrix' }, 'csrf-1', fetchMock);
    await removeFromWatchlist('movie', 603, 'csrf-1', fetchMock);
    const [post, del] = fetchMock.mock.calls;
    expect(post?.[0]).toBe('/api/watchlist');
    expect(post?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ tmdbId: 603, mediaType: 'movie', title: 'The Matrix' }),
    });
    expect((post?.[1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
    expect(del?.[0]).toBe('/api/watchlist/603?mediaType=movie');
    expect(del?.[1]).toMatchObject({ method: 'DELETE' });
  });
});

const QUOTAS: QuotaGroup[] = [
  {
    integration: 'seerr',
    label: 'Movies & TV',
    buckets: [
      { kind: 'movie', label: 'Movies', bucket: { limit: 5, used: 3, remaining: 2, days: 7, restricted: false } },
    ],
  },
] as QuotaGroup[];

describe('Discover poster card stays clean', () => {
  it('renders only the open button with no quick-request tools or overflow menu', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['movies_tv'])}>
        <ToastProvider>
          <TitleActionsProvider
            csrfToken="csrf-1"
            userId={1}
            isAdmin={false}
            navigate={vi.fn()}
            mediaBackend={BACKEND()}
            initialQuotas={QUOTAS}
            skipFetch
          >
            <MediaPosterCard item={ITEM} onOpen={vi.fn()} onQuickRequest={vi.fn()} />
          </TitleActionsProvider>
        </ToastProvider>
      </FeaturesProvider>,
    );
    expect(html).not.toContain('data-art-zone="tools"');
    expect(html).not.toContain('data-art-zone="menu"');
    expect(html).not.toContain('aria-haspopup="menu"');
    const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
    expect(html).toContain('aria-label="The Matrix"');
  });
});

function resetHarness(): void {
  harness.states = [];
  harness.refs = [];
  harness.memos = [];
  harness.callbacks = [];
  harness.slots = [];
  harness.pending = [];
  harness.stateIdx = 0;
  harness.refIdx = 0;
  harness.memoIdx = 0;
  harness.cbIdx = 0;
  harness.effIdx = 0;
  harness.idCounter = 0;
}

function unmountHarness(): void {
  for (const slot of harness.slots) {
    if (typeof slot.cleanup === 'function') slot.cleanup();
    slot.cleanup = undefined;
    slot.deps = undefined;
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function watchlistResponse(items: readonly SeerrMediaItem[]): WatchlistResponse {
  return {
    provider: { id: 'local', label: 'Local', synced: false },
    items: [...items],
    totalResults: items.length,
    relink: null,
  };
}

describe('shared watchlist state between TitleActionsProvider and Discover row', () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    unmountHarness();
    vi.restoreAllMocks();
  });

  function renderSharedProbe(opts: {
    readonly features: ReadonlySet<string>;
    readonly title?: string;
    readonly loadRowOnMount?: boolean;
  }): {
    row: WatchlistRowState;
    saveAction: TitleActionItem | undefined;
    toastErrorSpy: ReturnType<typeof vi.spyOn>;
    rerender: () => void;
  } {
    const target = seerrMediaActionTarget({
      ...DETAIL,
      title: opts.title ?? DETAIL.title,
    });
    let capturedRow!: WatchlistRowState;
    let capturedSave: TitleActionItem | undefined;
    let capturedToast!: ReturnType<typeof useToast>;
    let toastErrorSpy!: ReturnType<typeof vi.spyOn>;

    function Probe(): null {
      const row = useWatchlistRow();
      const actions = useTitleActions(target, 'window');
      const toast = useToast();
      capturedRow = row;
      capturedSave = actions.find((a) => a.id === 'save');
      capturedToast = toast;
      useEffect(() => {
        if (opts.loadRowOnMount) {
          void row.load.start();
        }
      }, [row.load]);
      return null;
    }

    const renderPass = (): void => {
      harness.stateIdx = 0;
      harness.refIdx = 0;
      harness.memoIdx = 0;
      harness.cbIdx = 0;
      harness.effIdx = 0;
      harness.idCounter = 0;
      harness.pending = [];
      renderToStaticMarkup(
        <FeaturesProvider available={opts.features}>
          <ToastProvider>
            <TitleActionsProvider
              csrfToken="csrf-1"
              userId={1}
              isAdmin={false}
              navigate={vi.fn()}
              mediaBackend={BACKEND()}
              initialSavedItems={[]}
              initialQuotas={QUOTAS}
              initialIssueProviders={[]}
              initialEreaders={{ smtpConfigured: false, devices: [] }}
            >
              <Probe />
            </TitleActionsProvider>
          </ToastProvider>
        </FeaturesProvider>,
      );
      const pending = harness.pending.splice(0);
      for (const run of pending) run();
    };

    renderPass();
    toastErrorSpy = vi.spyOn(capturedToast, 'error');

    return {
      get row() {
        return capturedRow;
      },
      get saveAction() {
        return capturedSave;
      },
      toastErrorSpy,
      rerender: renderPass,
    };
  }

  it('fetches GET /api/watchlist only once on mount when both TitleActionsProvider and Discover row are rendered', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse(watchlistResponse([ITEM])));

    const probe = renderSharedProbe({
      features: new Set(['movies_tv']),
      loadRowOnMount: true,
    });
    await flush();
    probe.rerender();

    const watchlistCalls = fetchSpy.mock.calls.filter(([url]) => url === '/api/watchlist');
    expect(watchlistCalls).toHaveLength(1);
    expect(probe.row.watchlist).toEqual([ITEM]);
    expect(probe.saveAction).toMatchObject({ label: 'On watchlist', active: true });
  });

  it('updates the Discover row after toggling add in a title window', async () => {
    let serverItems: SeerrMediaItem[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/watchlist' && method === 'GET') {
        return jsonResponse(watchlistResponse(serverItems));
      }
      if (url === '/api/watchlist' && method === 'POST') {
        serverItems = [ITEM];
        return jsonResponse({ ok: true });
      }
      if (url === '/api/title-links/resolve' && method === 'POST') {
        return jsonResponse({ links: [] });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const probe = renderSharedProbe({ features: new Set(['movies_tv']) });
    await flush();
    probe.rerender();

    expect(probe.row.watchlist).toEqual([]);
    expect(probe.saveAction).toMatchObject({ label: 'Add to watchlist', active: false });

    await probe.saveAction?.onRun?.();
    await flush();
    probe.rerender();

    expect(probe.row.watchlist).toEqual([ITEM]);
    const rows = buildWatchlistRows(probe.row.watchlist, probe.row.provider, probe.row.relink, {
      openSeerrDetail: vi.fn(),
      signInAgain: vi.fn(),
    });
    expect(rows).toHaveLength(1);
    expect(renderToStaticMarkup(rows[0]!.render(true, vi.fn()))).toContain('The Matrix');
    expect(probe.saveAction).toMatchObject({ label: 'On watchlist', active: true });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/watchlist',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('updates title window button state when Discover reloads the watchlist', async () => {
    let serverItems: SeerrMediaItem[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/watchlist' && method === 'GET') {
        return jsonResponse(watchlistResponse(serverItems));
      }
      if (url === '/api/title-links/resolve' && method === 'POST') {
        return jsonResponse({ links: [] });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const probe = renderSharedProbe({ features: new Set(['movies_tv']) });
    await flush();
    probe.rerender();
    expect(probe.saveAction).toMatchObject({ label: 'Add to watchlist', active: false });

    serverItems = [ITEM];
    await probe.row.load.start();
    await flush();
    probe.rerender();

    expect(probe.row.watchlist).toEqual([ITEM]);
    expect(probe.saveAction).toMatchObject({ label: 'On watchlist', active: true });
  });

  it('does not fetch GET /api/watchlist when movies_tv feature is disabled', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse(watchlistResponse([])));

    renderSharedProbe({ features: new Set(['books']) });
    await flush();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('trims surrounding spaces on title and omits whitespace-only title on add', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/watchlist' && method === 'GET') {
        return jsonResponse(watchlistResponse([]));
      }
      if (url === '/api/watchlist' && method === 'POST') {
        return jsonResponse({ ok: true });
      }
      if (url === '/api/title-links/resolve' && method === 'POST') {
        return jsonResponse({ links: [] });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const trimmedProbe = renderSharedProbe({
      features: new Set(['movies_tv']),
      title: '  The Matrix  ',
    });
    await flush();
    trimmedProbe.rerender();
    await trimmedProbe.saveAction?.onRun?.();

    const postWithTitle = fetchSpy.mock.calls.find(
      ([url, init]) => url === '/api/watchlist' && init?.method === 'POST',
    );
    expect(postWithTitle?.[1]?.body).toBe(
      JSON.stringify({ tmdbId: 603, mediaType: 'movie', title: 'The Matrix' }),
    );

    resetHarness();
    unmountHarness();
    fetchSpy.mockClear();

    const blankProbe = renderSharedProbe({
      features: new Set(['movies_tv']),
      title: '   \t  ',
    });
    await flush();
    blankProbe.rerender();
    await blankProbe.saveAction?.onRun?.();

    const postWithoutTitle = fetchSpy.mock.calls.find(
      ([url, init]) => url === '/api/watchlist' && init?.method === 'POST',
    );
    expect(postWithoutTitle?.[1]?.body).toBe(
      JSON.stringify({ tmdbId: 603, mediaType: 'movie' }),
    );
  });

  it('surfaces 409 relink error message as an error toast and keeps button state unchanged on remove failure', async () => {
    const serverError = 'Sign in again to remove items from your synced watchlist.';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/watchlist' && method === 'GET') {
        return jsonResponse(watchlistResponse([ITEM]));
      }
      if (url === '/api/watchlist/603?mediaType=movie' && method === 'DELETE') {
        return jsonResponse({ code: 'relink_required', error: serverError }, 409);
      }
      if (url === '/api/title-links/resolve' && method === 'POST') {
        return jsonResponse({ links: [] });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const probe = renderSharedProbe({ features: new Set(['movies_tv']) });
    await flush();
    probe.rerender();

    expect(probe.saveAction).toMatchObject({ label: 'On watchlist', active: true });

    const toastSpy = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    runTitleAction(probe.saveAction!, { toast: toastSpy });
    await flush();
    probe.rerender();

    expect(toastSpy.error).toHaveBeenCalledWith(serverError);
    expect(toastSpy.success).not.toHaveBeenCalled();
    expect(probe.saveAction).toMatchObject({ label: 'On watchlist', active: true });
    expect(probe.row.watchlist).toEqual([ITEM]);
  });
});
