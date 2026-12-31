// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type ActivityFeedResponse,
  type ActivityItem,
  type ActivityKind,
} from '@homelobby/shared';
import { statsPage } from '../../../pages/builtin/stats';
import { createUserPageState } from '../../../pages/pageState';
import type { PageContext } from '../../../pages/types';
import { renderWithProviders, stubFetch } from '../../../test/dom';

function item(id: string, kind: ActivityKind, title: string, serviceSlug: string): ActivityItem {
  return {
    id,
    kind,
    sourceId: serviceSlug,
    serviceSlug,
    user: { id: 1, username: 'alice', thumb: null },
    title,
    subtitle: null,
    mediaType: 'movie',
    detail: null,
    occurredAt: '2026-12-29T11:00:00.000Z',
  };
}

const ALL: ActivityFeedResponse = {
  scope: 'server',
  items: [
    item('w-1', 'watched', 'Dune: Part Two', 'plex'),
    item('s-1', 'saved', 'Project Hail Mary', 'homelobby'),
  ],
  summary: {
    total: 7,
    byKind: [
      { kind: 'watched', count: 5 },
      { kind: 'saved', count: 2 },
    ],
    byUser: [],
    byService: [
      { serviceSlug: 'plex', count: 5 },
      { serviceSlug: 'homelobby', count: 2 },
    ],
  },
  sources: [],
};

const SAVED: ActivityFeedResponse = {
  scope: 'server',
  items: [item('s-1', 'saved', 'Project Hail Mary', 'homelobby')],
  summary: {
    total: 2,
    byKind: [{ kind: 'saved', count: 2 }],
    byUser: [],
    byService: [{ serviceSlug: 'homelobby', count: 2 }],
  },
  sources: [],
};

function makePageContext(): PageContext {
  return {
    user: { id: 1, username: 'alice', role: 'admin' },
    isAdmin: true,
    csrfToken: 'csrf-1',
    availableFeatures: new Set([FEATURE_IDS.stats]),
    featureKey: 'stats',
    navigate: vi.fn(),
    refreshFeatures: vi.fn(),
    refreshAppInfo: vi.fn(),
    filter: 'all',
    status: {
      available: true,
      state: {
        overview: null,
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

function renderStats(savedHandler: unknown = SAVED) {
  const stub = stubFetch({
    'GET /api/admin/activity/users': { users: [] },
    'GET /api/admin/activity/setup': { users: [] },
    'GET /api/admin/activity': ALL,
    'GET /api/admin/activity?kinds=saved': savedHandler,
  });
  const view = renderWithProviders(<>{statsPage.render(makePageContext())}</>);
  return { ...stub, ...view };
}

function summaryRow(label: string): string | null | undefined {
  const summary = screen.getByRole('region', { name: 'Activity summary' });
  return within(summary).getByText(label).closest('li')?.textContent;
}

describe('Stats activity filters', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('changes only the activity card when a kind tab is picked', async () => {
    const { user, calls } = renderStats();
    const feed = await screen.findByRole('region', { name: 'Activity feed' });
    expect(await within(feed).findByText('Dune: Part Two')).toBeTruthy();

    await user.click(within(feed).getByRole('tab', { name: 'Saved' }));
    await waitFor(() => expect(within(feed).queryByText('Dune: Part Two')).toBeNull());

    expect(within(feed).getByText('Project Hail Mary')).toBeTruthy();
    expect(
      calls.filter((c) => c.url === '/api/admin/activity?kinds=saved' && c.method === 'GET'),
    ).toHaveLength(1);
    expect(summaryRow('Watched')).toBe('Watched5');
    expect(summaryRow('Saved')).toBe('Saved2');

    const select = within(feed).getByRole('combobox', { name: 'Service' });
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.getAttribute('value')),
    ).toEqual(['', 'plex', 'homelobby']);
  });

  it('keeps the old rows and shows a header spinner while refetching', async () => {
    let release: (value: ActivityFeedResponse) => void = () => undefined;
    const pending = new Promise<ActivityFeedResponse>((resolve) => {
      release = resolve;
    });
    const { user } = renderStats(() => pending);
    const feed = await screen.findByRole('region', { name: 'Activity feed' });
    const row = await within(feed).findByText('Dune: Part Two');
    expect(within(feed).queryByRole('status', { name: 'Updating' })).toBeNull();

    await user.click(within(feed).getByRole('tab', { name: 'Saved' }));

    expect(await within(feed).findByRole('status', { name: 'Updating' })).toBeTruthy();
    expect(row.isConnected).toBe(true);
    const list = row.closest('[aria-busy]');
    expect(list?.getAttribute('aria-busy')).toBe('true');
    expect(list?.className).toContain('opacity-60');
    expect(within(feed).queryByText('Updating…')).toBeNull();

    release(SAVED);
    await waitFor(() =>
      expect(within(feed).queryByRole('status', { name: 'Updating' })).toBeNull(),
    );
    expect(within(feed).queryByText('Dune: Part Two')).toBeNull();
  });

  it('refreshes the summary and the filtered feed together', async () => {
    const { user, calls } = renderStats();
    const feed = await screen.findByRole('region', { name: 'Activity feed' });
    await user.click(await within(feed).findByRole('tab', { name: 'Saved' }));
    await waitFor(() => expect(within(feed).queryByText('Dune: Part Two')).toBeNull());
    const before = calls.length;

    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      const urls = calls.slice(before).map((c) => c.url);
      expect(urls).toContain('/api/admin/activity');
      expect(urls).toContain('/api/admin/activity?kinds=saved');
    });
  });

  it('offers no Bookmarked tab', async () => {
    renderStats();
    const feed = await screen.findByRole('region', { name: 'Activity feed' });
    expect(within(feed).getByRole('tab', { name: 'Saved' })).toBeTruthy();
    expect(within(feed).queryByRole('tab', { name: 'Bookmarked' })).toBeNull();
  });
});
