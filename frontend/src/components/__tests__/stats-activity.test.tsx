import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  ActivityFeedResponse,
  AdminActivityUser,
  UserStatsResponse,
} from '@homelobby/shared';

const hookHarness = vi.hoisted(() => ({
  active: false,
  slots: [] as unknown[],
  idx: 0,
  toastStub: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      if (!hookHarness.active) return actual.useState(initial);
      const i = hookHarness.idx++;
      if (!(i in hookHarness.slots)) {
        hookHarness.slots[i] =
          typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (next: T | ((prev: T) => T)): void => {
        const prev = hookHarness.slots[i] as T;
        hookHarness.slots[i] =
          typeof next === 'function' ? (next as (value: T) => T)(prev) : next;
      };
      return [hookHarness.slots[i] as T, setter];
    },
    useRef: <T,>(initial: T): { current: T } => {
      if (!hookHarness.active) return actual.useRef(initial);
      const i = hookHarness.idx++;
      if (!(i in hookHarness.slots)) {
        hookHarness.slots[i] = { current: initial };
      }
      return hookHarness.slots[i] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(
      fn: T,
      deps: ReadonlyArray<unknown>,
    ): T => {
      if (!hookHarness.active) return actual.useCallback(fn, deps);
      hookHarness.idx++;
      return fn;
    },
    useMemo: <T,>(fn: () => T, deps: ReadonlyArray<unknown>): T => {
      if (!hookHarness.active) return actual.useMemo(fn, deps);
      hookHarness.idx++;
      return fn();
    },
    useEffect: (fn: () => void | (() => void), deps?: ReadonlyArray<unknown>): void => {
      if (!hookHarness.active) actual.useEffect(fn, deps);
      hookHarness.idx++;
    },
    useContext: <T,>(ctx: React.Context<T>): T => {
      if (!hookHarness.active) return actual.useContext(ctx);
      hookHarness.idx++;
      return hookHarness.toastStub as unknown as T;
    },
  };
});

import { resolveActivityScope, resolveViewingTarget, statsPage } from '../../pages/builtin/stats';
import { fetchActivity, fetchStatsFor } from '../../services/api';
import { ActivityFeed, ActivitySummary } from '../stats';
import { Select, STATUS_TONE_CLASSES, TabStrip } from '../ui';
import { StatsView, type StatsViewProps } from '../views';

function withHooks<T>(fn: () => T): T {
  hookHarness.active = true;
  hookHarness.slots = [];
  hookHarness.idx = 0;
  try {
    return fn();
  } finally {
    hookHarness.active = false;
  }
}

const ALICE: AdminActivityUser = {
  id: 1,
  username: 'alice',
  thumb: null,
  role: 'admin',
  lastLoginAt: '2026-12-29T10:00:00Z',
};

const BOB: AdminActivityUser = {
  id: 42,
  username: 'bob',
  thumb: null,
  role: 'user',
  lastLoginAt: '2026-12-29T09:00:00Z',
};

function sampleStats(username = 'bob'): UserStatsResponse {
  return {
    configured: true,
    username,
    watchTime: [{ queryDays: 7, totalPlays: 4, totalTimeSeconds: 7200 }],
    topPlayers: [{ playerName: 'Apple TV', platform: 'tvOS', totalPlays: 4 }],
    recentHistory: [
      {
        title: 'Arrival',
        fullTitle: 'Arrival (2016)',
        mediaType: 'movie',
        year: 2016,
        playedAt: '2026-12-29T12:00:00Z',
        durationSeconds: 3600,
        watchedStatus: 1,
        player: 'Apple TV',
      },
    ],
    fetchedAt: '2026-12-29T12:30:00Z',
  };
}

function sampleFeed(scope: 'user' | 'server' = 'user'): ActivityFeedResponse {
  return {
    scope,
    items: [
      {
        id: 'plex:1',
        kind: 'watched',
        sourceId: 'tautulli',
        serviceSlug: 'plex',
        user: { id: 1, username: 'alice', thumb: null },
        title: 'Dune: Part Two',
        subtitle: '2024',
        mediaType: 'movie',
        detail: '100%',
        occurredAt: '2026-12-29T11:00:00Z',
      },
      {
        id: 'seerr:2',
        kind: 'requested',
        sourceId: 'seerr',
        serviceSlug: 'seerr',
        user: { id: 42, username: 'bob', thumb: null },
        title: 'Severance',
        subtitle: 'Season 2',
        mediaType: 'tv',
        detail: 'available',
        occurredAt: '2026-12-29T10:30:00Z',
      },
      {
        id: 'hl:3',
        kind: 'saved',
        sourceId: 'homelobby',
        serviceSlug: 'homelobby',
        user: { id: 42, username: 'bob', thumb: null },
        title: 'The Left Hand of Darkness',
        subtitle: null,
        mediaType: 'book',
        detail: null,
        occurredAt: '2026-12-29T09:30:00Z',
      },
    ],
    summary: {
      total: 3,
      byKind: [
        { kind: 'watched', count: 1 },
        { kind: 'requested', count: 1 },
        { kind: 'saved', count: 1 },
      ],
      byService: [
        { serviceSlug: 'plex', count: 1 },
        { serviceSlug: 'seerr', count: 1 },
        { serviceSlug: 'homelobby', count: 1 },
      ],
      byUser: [
        { user: { id: 42, username: 'bob', thumb: null }, count: 2 },
        { user: { id: 1, username: 'alice', thumb: null }, count: 1 },
      ],
    },
    sources: [
      { id: 'tautulli', ok: true },
      { id: 'seerr', ok: true },
    ],
  };
}

function baseProps(over: Partial<StatsViewProps> = {}): StatsViewProps {
  return {
    stats: null,
    loading: false,
    refreshing: false,
    error: null,
    onRefresh: vi.fn(async () => undefined),
    isAdmin: false,
    statsAvailable: true,
    viewing: 42,
    users: [],
    onViewingChange: vi.fn(),
    activity: {
      data: sampleFeed('user'),
      loading: false,
      error: null,
      refresh: vi.fn(async () => undefined),
    },
    summary: {
      data: sampleFeed('user'),
      loading: false,
      error: null,
      refresh: vi.fn(async () => undefined),
    },
    filters: {},
    onFiltersChange: vi.fn(),
    target: null,
    serviceNames: new Map([
      ['plex', 'Plex Media'],
      ['seerr', 'Seerr'],
    ]),
    ...over,
  };
}

function collectElements(
  node: ReactNode,
  predicate: (el: ReactElement) => boolean,
  out: ReactElement[] = [],
): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) {
      collectElements(child, predicate, out);
    }
    return out;
  }
  if (!isValidElement(node)) {
    return out;
  }
  if (predicate(node)) {
    out.push(node);
  }
  const props = node.props as { readonly children?: ReactNode };
  if (props.children !== undefined) {
    collectElements(props.children, predicate, out);
  }
  return out;
}

function makeFetchMock(body: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  ) as unknown as typeof fetch;
}

describe('Stats & Activity UI', () => {
  it('regular user sees their own activity and no Viewing picker', () => {
    const html = renderToStaticMarkup(
      <StatsView {...baseProps({ stats: sampleStats('bob') })} />,
    );

    expect(html).toContain('Your stats');
    expect(html).toContain('Recent plays');
    expect(html).not.toContain('Recent activity');
    expect(html).toContain('Watch history');
    expect(html).toContain('Dune: Part Two');
    expect(html).toContain('2024 · Plex Media');
    expect(html).toContain('The Left Hand of Darkness');
    expect(html).toContain('Home Lobby');
    expect(html).not.toContain('Viewing');
    expect(html).not.toContain('Everyone');
    expect(html).not.toContain('Most active');
    // Feed in person view must not prefix subtitles with username.
    expect(html).not.toContain('alice · 2024');
  });

  it('regular user without a watch-stats service still sees the activity feed', () => {
    expect(statsPage.requiresAnyFeature).toBeUndefined();
    expect(statsPage.description).toBe('Watch history, requests, downloads and more');

    const html = renderToStaticMarkup(
      <StatsView
        {...baseProps({
          statsAvailable: false,
          stats: null,
        })}
      />,
    );

    expect(html).toContain('Your stats');
    expect(html).toContain('Dune: Part Two');
    expect(html).toContain('Severance');
    expect(html).not.toContain('Watch history');
    expect(html).not.toContain('Top players');
    expect(html).not.toContain('Recent plays');
    expect(html).not.toContain('Stats integration not configured');
    expect(html).not.toContain('Try refreshing to load your Plex activity');
  });

  it('admin defaults to Everyone: summary and feed with usernames, no watch sections', () => {
    const html = renderToStaticMarkup(
      <StatsView
        {...baseProps({
          isAdmin: true,
          statsAvailable: true,
          stats: sampleStats('alice'),
          viewing: 'server',
          users: [ALICE, BOB],
          activity: {
            data: sampleFeed('server'),
            loading: false,
            error: null,
            refresh: vi.fn(async () => undefined),
          },
        })}
      />,
    );

    expect(html).toContain('>Stats</h1>');
    expect(html).toContain('Viewing');
    expect(html).toContain('Everyone');
    expect(html).toContain('alice');
    expect(html).toContain('bob');
    expect(html).toContain('By type');
    expect(html).toContain('Most active');
    expect(html).toContain('By service');
    expect(html).toContain(
      'Based on each person&#x27;s recent activity. Updates every couple of minutes.',
    );
    expect(html).toContain('alice · 2024 · Plex Media');
    expect(html).toContain('bob · Season 2 · Seerr');
    expect(html).not.toContain('Watch time summary');
    expect(html).not.toContain('Top players');
    expect(html).not.toContain('Recent plays');
    expect(html).not.toContain('Watch history');
  });

  it('admin picking a user loads that user\'s stats and activity URLs', async () => {
    const onViewingChange = vi.fn();
    const tree = withHooks(() =>
      StatsView(
        baseProps({
          isAdmin: true,
          viewing: 'server',
          users: [ALICE, BOB],
          onViewingChange,
        }),
      ),
    );

    const selects = collectElements(tree, (el) => el.type === Select);
    const viewingSelect = selects.find(
      (el) => (el.props as { readonly name?: string }).name === 'viewing',
    );
    expect(viewingSelect).toBeDefined();

    const onChange = (viewingSelect?.props as {
      readonly onChange?: (e: { target: { value: string } }) => void;
    }).onChange;
    onChange?.({ target: { value: '42' } });
    expect(onViewingChange).toHaveBeenCalledWith(42);

    onChange?.({ target: { value: 'server' } });
    expect(onViewingChange).toHaveBeenCalledWith('server');

    expect(resolveViewingTarget(true, 'server', 1)).toBeNull();
    expect(resolveViewingTarget(true, 1, 1)).toBeNull();
    expect(resolveViewingTarget(true, 42, 1)).toEqual({ userId: 42 });
    expect(resolveActivityScope(true, 'server', 1)).toEqual({ kind: 'server' });
    expect(resolveActivityScope(true, 1, 1)).toEqual({ kind: 'me' });
    expect(resolveActivityScope(true, 42, 1)).toEqual({ kind: 'user', userId: 42 });

    const statsFetch = makeFetchMock(sampleStats('bob'));
    await fetchStatsFor({ userId: 42 }, false, statsFetch);
    expect(statsFetch).toHaveBeenCalledWith('/api/admin/stats/users/42', expect.any(Object));

    const activityFetch = makeFetchMock(sampleFeed('user'));
    await fetchActivity({ kind: 'user', userId: 42 }, {}, activityFetch);
    expect(activityFetch).toHaveBeenCalledWith(
      '/api/admin/activity?userId=42',
      expect.any(Object),
    );
  });

  it('clicking a Most active user switches the view; clicking a service filters the feed', () => {
    const onViewingChange = vi.fn();
    const onFiltersChange = vi.fn();
    const feed = sampleFeed('server');

    const viewTree = withHooks(() =>
      StatsView(
        baseProps({
          isAdmin: true,
          viewing: 'server',
          users: [ALICE, BOB],
          onViewingChange,
          onFiltersChange,
          activity: {
            data: feed,
            loading: false,
            error: null,
            refresh: vi.fn(async () => undefined),
          },
        }),
      ),
    );

    const summaryNodes = collectElements(viewTree, (el) => el.type === ActivitySummary);
    expect(summaryNodes).toHaveLength(1);
    const summaryEl = ActivitySummary(
      summaryNodes[0]?.props as Parameters<typeof ActivitySummary>[0],
    );
    const buttons = collectElements(summaryEl, (el) => el.type === 'button');

    const bobButton = buttons.find((btn) =>
      renderToStaticMarkup(btn).includes('bob'),
    );
    expect(bobButton).toBeDefined();
    (bobButton?.props as { readonly onClick?: () => void }).onClick?.();
    expect(onViewingChange).toHaveBeenCalledWith(42);

    const plexButton = buttons.find((btn) =>
      renderToStaticMarkup(btn).includes('Plex Media'),
    );
    expect(plexButton).toBeDefined();
    (plexButton?.props as { readonly onClick?: () => void }).onClick?.();
    expect(onFiltersChange).toHaveBeenCalledWith({ services: ['plex'] });
  });

  it('kind tabs pass kinds to the activity request', async () => {
    const onFiltersChange = vi.fn();
    const feedTree = withHooks(() =>
      ActivityFeed({
        data: sampleFeed('user'),
        loading: false,
        error: null,
        filters: {},
        onFiltersChange,
        serviceOptions: [],
      }),
    );

    const strips = collectElements(feedTree, (el) => el.type === TabStrip);
    expect(strips).toHaveLength(1);
    const stripProps = strips[0]?.props as Parameters<typeof TabStrip>[0];
    expect(stripProps.ariaLabel).toBe('Activity type');
    expect(stripProps.items.map((item) => item.id)).toEqual([
      'all',
      'watched',
      'requested',
      'downloaded',
      'watchlisted',
      'saved',
    ]);

    stripProps.onSelect('requested');
    expect(onFiltersChange).toHaveBeenCalledWith({ kinds: ['requested'] });

    stripProps.onSelect('all');
    expect(onFiltersChange).toHaveBeenCalledWith({ kinds: undefined });

    const fetchMock = makeFetchMock(sampleFeed('user'));
    await fetchActivity({ kind: 'me' }, { kinds: ['requested'] }, fetchMock);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/activity/me?kinds=requested',
      expect.any(Object),
    );
  });

  it('renders a saved book the same whether its mediaType is book or ebook', () => {
    const feed = sampleFeed('user');
    const base = feed.items[0]!;
    const render = (mediaType: string): string =>
      renderToStaticMarkup(
        <ActivityFeed
          data={{ ...feed, items: [{ ...base, kind: 'saved', mediaType, detail: null }] }}
          loading={false}
          error={null}
          filters={{}}
          onFiltersChange={vi.fn()}
          serviceOptions={[]}
        />,
      );

    expect(render('book')).toContain('Saved');
    expect(render('book')).toBe(render('ebook'));
  });

  it('renders partial source warning, empty/loading/error states, request tone, and refresh', () => {
    const partial = renderToStaticMarkup(
      <ActivityFeed
        data={{
          ...sampleFeed('user'),
          sources: [
            { id: 'tautulli', ok: true },
            { id: 'seerr', ok: false },
          ],
        }}
        loading={false}
        error={null}
        filters={{}}
        onFiltersChange={vi.fn()}
        serviceOptions={[]}
      />,
    );
    expect(partial).toContain('Some services did not respond; showing what loaded.');
    expect(partial).toContain(STATUS_TONE_CLASSES.success);

    const empty = renderToStaticMarkup(
      <ActivityFeed
        data={{
          scope: 'user',
          items: [],
          summary: { total: 0, byKind: [], byService: [], byUser: [] },
          sources: [],
        }}
        loading={false}
        error={null}
        filters={{}}
        onFiltersChange={vi.fn()}
        serviceOptions={[]}
      />,
    );
    expect(empty).toContain('No activity yet.');

    const loadingHtml = renderToStaticMarkup(
      <ActivityFeed
        data={null}
        loading={true}
        error={null}
        filters={{}}
        onFiltersChange={vi.fn()}
        serviceOptions={[]}
      />,
    );
    expect(loadingHtml).toContain('Loading activity…');

    const errorHtml = renderToStaticMarkup(
      <ActivityFeed
        data={null}
        loading={false}
        error="Could not load activity."
        filters={{}}
        onFiltersChange={vi.fn()}
        serviceOptions={[]}
      />,
    );
    expect(errorHtml).toContain('Could not load activity.');

    const onRefresh = vi.fn(async () => undefined);
    const refreshActivity = vi.fn(async () => undefined);
    const viewTree = withHooks(() =>
      StatsView(
        baseProps({
          onRefresh,
          activity: {
            data: sampleFeed('user'),
            loading: false,
            error: null,
            refresh: refreshActivity,
          },
        }),
      ),
    );
    const refreshBtn = collectElements(viewTree, (el) => el.type === 'button').find((btn) =>
      renderToStaticMarkup(btn).includes('Refresh'),
    );
    expect(refreshBtn).toBeDefined();
    (refreshBtn?.props as { readonly onClick?: () => void }).onClick?.();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(refreshActivity).toHaveBeenCalledTimes(1);
  });
});
