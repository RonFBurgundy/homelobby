// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type ActivityFeedResponse,
  type AdminActivityUser,
  type SetupOverviewResponse,
  type UserSetupResponse,
  type UserStatsResponse,
  type WatchHistoryResponse,
} from '@homelobby/shared';
import { statsPage } from '../../../../pages/builtin/stats';
import { createUserPageState } from '../../../../pages/pageState';
import type { PageContext } from '../../../../pages/types';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { ActivityFeed, ActivitySummary, SetupOverview } from '../../../stats';
import { StatsView } from '../../../views/StatsView';

const ALICE: AdminActivityUser = {
  id: 1,
  username: 'alice',
  thumb: null,
  role: 'admin',
  lastLoginAt: '2026-12-29T10:00:00.000Z',
};

const BOB: AdminActivityUser = {
  id: 42,
  username: 'bob',
  thumb: null,
  role: 'user',
  lastLoginAt: '2026-12-29T09:00:00.000Z',
};

const SERVER_ACTIVITY: ActivityFeedResponse = {
  scope: 'server',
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
      occurredAt: '2026-12-29T11:00:00.000Z',
    },
    {
      id: 'seerr:2',
      kind: 'requested',
      sourceId: 'seerr',
      serviceSlug: 'seerr',
      user: { id: 42, username: 'bob', thumb: null },
      title: 'Severance',
      subtitle: 'TV',
      mediaType: 'tv',
      detail: 'available',
      occurredAt: '2026-12-29T10:00:00.000Z',
    },
  ],
  summary: {
    total: 2,
    byKind: [
      { kind: 'watched', count: 1 },
      { kind: 'requested', count: 1 },
    ],
    byUser: [
      { user: { id: 42, username: 'bob', thumb: null }, count: 2 },
      { user: { id: 1, username: 'alice', thumb: null }, count: 1 },
    ],
    byService: [
      { serviceSlug: 'plex', count: 1 },
      { serviceSlug: 'seerr', count: 1 },
    ],
  },
  sources: [
    { id: 'tautulli', ok: true },
    { id: 'seerr', ok: true },
  ],
};

const WATCHED_ONLY_ACTIVITY: ActivityFeedResponse = {
  ...SERVER_ACTIVITY,
  items: [SERVER_ACTIVITY.items[0]!],
};

const SEERR_ONLY_ACTIVITY: ActivityFeedResponse = {
  ...SERVER_ACTIVITY,
  items: [SERVER_ACTIVITY.items[1]!],
};

const BOB_ACTIVITY: ActivityFeedResponse = {
  scope: 'user',
  items: [SERVER_ACTIVITY.items[1]!],
  summary: {
    total: 1,
    byKind: [{ kind: 'requested', count: 1 }],
    byUser: [{ user: { id: 42, username: 'bob', thumb: null }, count: 1 }],
    byService: [{ serviceSlug: 'seerr', count: 1 }],
  },
  sources: [{ id: 'seerr', ok: true }],
};

const SETUP_OVERVIEW: SetupOverviewResponse = {
  users: [
    {
      user: { id: 42, username: 'bob', thumb: null },
      done: 2,
      todo: 1,
      dismissed: 0,
      linkedServices: ['plex', 'seerr'],
    },
  ],
};

const BOB_SETUP: UserSetupResponse = {
  items: [
    {
      id: 'plex-pin',
      sourceId: 'onboarding',
      serviceSlug: 'plex',
      label: 'Link Plex watchlist',
      detail: 'Not linked yet',
      state: 'todo',
      at: null,
      action: null,
    },
    {
      id: 'seerr-ready',
      sourceId: 'onboarding',
      serviceSlug: 'seerr',
      label: 'Request access ready',
      detail: null,
      state: 'done',
      at: '2026-12-28T08:00:00.000Z',
      action: null,
    },
  ],
  sources: [{ id: 'onboarding', ok: true }],
};

const BOB_STATS: UserStatsResponse = {
  configured: true,
  username: 'bob',
  watchTime: [{ queryDays: 7, totalPlays: 4, totalTimeSeconds: 7200 }],
  topPlayers: [{ playerName: 'Apple TV', platform: 'tvOS', totalPlays: 4 }],
  recentHistory: [
    {
      title: 'Arrival',
      fullTitle: 'Arrival (2016)',
      mediaType: 'movie',
      year: 2016,
      playedAt: '2026-12-29T12:00:00.000Z',
      durationSeconds: 3600,
      watchedStatus: 1,
      player: 'Apple TV',
    },
  ],
  fetchedAt: '2026-12-29T12:30:00.000Z',
};

const HISTORY_PAGE_1: WatchHistoryResponse = {
  configured: true,
  hasMore: true,
  items: [
    {
      id: 'h-1',
      title: 'Arrival',
      mediaType: 'movie',
      date: '2026-12-29T12:00:00.000Z',
      durationSeconds: 3600,
      percentComplete: 100,
    },
  ],
};

const HISTORY_PAGE_2: WatchHistoryResponse = {
  configured: true,
  hasMore: false,
  items: [
    {
      id: 'h-2',
      title: 'Interstellar',
      mediaType: 'movie',
      date: '2026-12-28T12:00:00.000Z',
      durationSeconds: 5400,
      percentComplete: 100,
    },
  ],
};

function makePageContext(isAdmin: boolean): PageContext {
  return {
    user: { id: 1, username: 'alice', role: isAdmin ? 'admin' : 'user' },
    isAdmin,
    csrfToken: 'csrf-1',
    availableFeatures: new Set([FEATURE_IDS.stats, FEATURE_IDS.moviesTv]),
    featureKey: 'stats,movies_tv',
    navigate: vi.fn(),
    refreshFeatures: vi.fn(),
    refreshAppInfo: vi.fn(),
    filter: 'all',
    status: {
      available: true,
      state: {
        overview: {
          summary: {
            overall: 'online',
            onlineCount: 2,
            degradedCount: 0,
            offlineCount: 0,
            unknownCount: 0,
            totalCount: 2,
          },
          services: [
            {
              serviceId: 1,
              slug: 'plex',
              name: 'Plex',
              category: 'media',
              state: 'online',
              statusCode: 200,
              latencyMs: 12,
              checkedAt: '2026-12-29T12:00:00.000Z',
              uptime24h: 100,
            },
            {
              serviceId: 2,
              slug: 'seerr',
              name: 'Seerr',
              category: 'requests',
              state: 'online',
              statusCode: 200,
              latencyMs: 15,
              checkedAt: '2026-12-29T12:00:00.000Z',
              uptime24h: 100,
            },
          ],
          incident: null,
          uptimeProviders: [],
          updatedAt: '2026-12-29T12:00:00.000Z',
        },
        statusByServiceId: new Map(),
        loading: false,
        refreshing: false,
        error: null,
        refreshNow: vi.fn().mockResolvedValue(undefined),
      },
    },
    initialSearch: '',
    pageState: createUserPageState(1).store,
  };
}

describe('Stats page interactions', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('switches admin Viewing picker between Everyone and a user, loads user stats + Setup card + watch history Load more + Refresh', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/activity/users': { users: [ALICE, BOB] },
      'GET /api/admin/activity': SERVER_ACTIVITY,
      'GET /api/admin/activity?kinds=watched': WATCHED_ONLY_ACTIVITY,
      'GET /api/admin/activity?services=seerr': SEERR_ONLY_ACTIVITY,
      'GET /api/admin/activity/setup': SETUP_OVERVIEW,
      'GET /api/admin/stats/users/42': BOB_STATS,
      'GET /api/admin/stats/users/42?refresh=1': BOB_STATS,
      'GET /api/admin/stats/users/42/summary': {
        stats: [{ id: 'plays', label: 'Plays', value: '4', serviceSlug: 'plex' }],
      },
      'GET /api/admin/stats/users/42/history?start=0&length=25': HISTORY_PAGE_1,
      'GET /api/admin/stats/users/42/history?start=1&length=25': HISTORY_PAGE_2,
      'GET /api/admin/activity?userId=42': BOB_ACTIVITY,
      'GET /api/admin/activity/setup?userId=42': BOB_SETUP,
    });

    const { user } = renderWithProviders(<>{statsPage.render(makePageContext(true))}</>);

    // Admin server view loads Everyone
    expect(await screen.findByText('Dune: Part Two')).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Setup by person' })).toBeTruthy();

    // Kind tab filters the feed
    const activitySection = screen.getByRole('region', { name: 'Activity feed' });
    await user.click(within(activitySection).getByRole('tab', { name: 'Watched' }));
    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'GET' && c.url === '/api/admin/activity?kinds=watched',
        ),
      ).toBe(true);
    });
    await waitFor(() => expect(within(activitySection).queryByText('Severance')).toBeNull());

    // Reset to All and test By service button in ActivitySummary
    await user.click(within(activitySection).getByRole('tab', { name: 'All' }));
    const summarySection = screen.getByRole('region', { name: 'Activity summary' });
    await user.click(within(summarySection).getByRole('button', { name: /Seerr/ }));
    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'GET' && c.url === '/api/admin/activity?services=seerr',
        ),
      ).toBe(true);
    });

    // Service select filter in ActivityFeed
    const serviceSelect = within(activitySection).getByRole('combobox', { name: 'Service' });
    await user.selectOptions(serviceSelect, '');
    await waitFor(() => {
      expect(screen.getByText('Dune: Part Two')).toBeTruthy();
    });

    // Viewing picker switches to Bob (42)
    const viewingSelect = screen.getByRole('combobox', { name: 'Viewing' });
    await user.selectOptions(viewingSelect, '42');

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/admin/stats/users/42'),
      ).toBe(true);
      expect(
        calls.some((c) => c.method === 'GET' && c.url === '/api/admin/activity?userId=42'),
      ).toBe(true);
      expect(
        calls.some((c) => c.method === 'GET' && c.url === '/api/admin/activity/setup?userId=42'),
      ).toBe(true);
    });

    // Setup card and Watch history render for Bob
    const setupCard = await screen.findByRole('region', { name: 'Setup' });
    expect(await within(setupCard).findByText('Link Plex watchlist')).toBeTruthy();
    const historySection = await screen.findByRole('region', { name: 'Watch history' });
    expect(await within(historySection).findByText('Arrival')).toBeTruthy();

    // Watch history Load more
    await user.click(within(historySection).getByRole('button', { name: 'Load more' }));
    expect(await within(historySection).findByText('Interstellar')).toBeTruthy();
    expect(
      calls.some(
        (c) =>
          c.method === 'GET' && c.url === '/api/admin/stats/users/42/history?start=1&length=25',
      ),
    ).toBe(true);

    // Refresh reloads stats with ?refresh=1
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.url === '/api/admin/stats/users/42?refresh=1'),
      ).toBe(true);
    });

    // Switch back to Everyone
    await user.selectOptions(viewingSelect, 'server');
    expect(await screen.findByRole('region', { name: 'Setup by person' })).toBeTruthy();
  });

  it('switches view when clicking a user in Most active or Setup by person', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/activity/users': { users: [ALICE, BOB] },
      'GET /api/admin/activity': SERVER_ACTIVITY,
      'GET /api/admin/activity/setup': SETUP_OVERVIEW,
      'GET /api/admin/stats/users/42': BOB_STATS,
      'GET /api/admin/stats/users/42/summary': { stats: [] },
      'GET /api/admin/stats/users/42/history?start=0&length=25': HISTORY_PAGE_2,
      'GET /api/admin/activity?userId=42': BOB_ACTIVITY,
      'GET /api/admin/activity/setup?userId=42': BOB_SETUP,
    });

    const { user, unmount } = renderWithProviders(<>{statsPage.render(makePageContext(true))}</>);

    const summarySection = await screen.findByRole('region', { name: 'Activity summary' });
    await user.click(await within(summarySection).findByRole('button', { name: /bob/i }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/admin/stats/users/42'),
      ).toBe(true);
    });
    unmount();

    // Also click Bob in Setup by person
    const { user: user2 } = renderWithProviders(<>{statsPage.render(makePageContext(true))}</>);
    const setupOverview = await screen.findByRole('region', { name: 'Setup by person' });
    await user2.click(await within(setupOverview).findByRole('button', { name: 'bob' }));
    await waitFor(() => {
      expect(
        calls.filter((c) => c.method === 'GET' && c.path === '/api/admin/stats/users/42').length,
      ).toBeGreaterThanOrEqual(2);
    });
  });

  it('renders error alert when non-admin stats fail to load and exercises StatsView/stats parts directly', async () => {
    stubFetch({
      'GET /api/stats/me': errorResponse(502, 'Tautulli offline'),
      'GET /api/stats/footer': { stats: [] },
      'GET /api/activity/me': { ...BOB_ACTIVITY, items: [] },
      'GET /api/activity/me/setup': { items: [], sources: [] },
    });

    const { unmount } = renderWithProviders(<>{statsPage.render(makePageContext(false))}</>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Tautulli offline');
    unmount();

    const onViewingChange = vi.fn();
    const onFiltersChange = vi.fn();
    const { user } = renderWithProviders(
      <StatsView
        stats={null}
        loading={false}
        refreshing={false}
        error={null}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
        isAdmin={true}
        statsAvailable={true}
        viewing="server"
        users={[ALICE, BOB]}
        onViewingChange={onViewingChange}
        activity={{
          data: SERVER_ACTIVITY,
          loading: false,
          error: null,
          refresh: vi.fn().mockResolvedValue(undefined),
        }}
        summary={{
          data: SERVER_ACTIVITY,
          loading: false,
          error: null,
          refresh: vi.fn().mockResolvedValue(undefined),
        }}
        setup={{
          setup: null,
          overview: SETUP_OVERVIEW,
          loading: false,
          error: null,
          refresh: vi.fn().mockResolvedValue(undefined),
        }}
        filters={{}}
        onFiltersChange={onFiltersChange}
        target={null}
      />,
    );

    expect(screen.getByRole('region', { name: 'Activity summary' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Setup by person' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Activity feed' })).toBeTruthy();

    await user.click(
      within(screen.getByRole('region', { name: 'Activity summary' })).getByRole('button', {
        name: /bob/i,
      }),
    );
    expect(onViewingChange).toHaveBeenCalledWith(42);
    void ActivitySummary;
    void SetupOverview;
    void ActivityFeed;
  });
});
