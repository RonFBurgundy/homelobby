// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import { Clapperboard, Disc3 } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_USER_PREFERENCES,
  type IssueSummary,
  type ServiceItem,
} from '@homelobby/shared';
import { PreferencesProvider } from '../../../../hooks';
import {
  createRequestUiRegistry,
  type RequestUiAdapter,
  type UnifiedRequestItem,
} from '../../../../requests';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import { pick } from '../../../../test/viewOptions';
import { NoMatches, SearchField } from '../../../ui';
import { IssuesView } from '../../../views/IssuesView';
import { MyRequestsView } from '../../../views/MyRequestsView';
import { ServicesView } from '../../../views/ServicesView';

function request(
  domain: string,
  title: string,
  subtitle: string,
  requestedBy: string,
  sortTime: number,
): UnifiedRequestItem {
  return {
    key: title,
    adapterId: domain,
    domain,
    domainLabel: domain,
    title,
    subtitle,
    coverUrl: null,
    status: 'pending',
    createdAt: '2026-01-02T00:00:00Z',
    sortTime,
    requestedBy,
    canCancel: false,
    onCancel: async () => undefined,
    issueTarget: null,
    groupId: null,
    groupKind: null,
    groupLabel: null,
  };
}

function adapter(
  id: string,
  icon: RequestUiAdapter['icon'],
  items: readonly UnifiedRequestItem[],
): RequestUiAdapter {
  return {
    id,
    domain: id,
    label: id,
    icon,
    order: 1,
    useItems: () => ({
      items,
      loading: false,
      loadingMore: false,
      error: null,
      loadMoreError: null,
      hasMore: false,
      configured: true,
      loadMore: async () => undefined,
      refresh: async () => undefined,
    }),
  };
}

function service(id: number, name: string, category: ServiceItem['category']): ServiceItem {
  return {
    id,
    slug: name.toLowerCase(),
    name,
    description: `${name} description`,
    category,
    categories: [category],
    launchUrl: `https://${name.toLowerCase()}.example.com`,
    launchLinkUsersCanSee: true,
    actionLabel: `Open ${name}`,
    extraLinks: [],
    appLinks: [],
    icon: 'globe',
    visibility: 'all_users',
    sortOrder: id,
    enabled: true,
  };
}

const searchBox = (name: string): HTMLInputElement =>
  screen.getByRole('searchbox', { name }) as HTMLInputElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('search bar pieces', () => {
  it('reports typing and clearing, and the empty state offers Clear', async () => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    const { user } = renderWithProviders(
      <>
        <SearchField name="q" label="Search things" placeholder="" value="ab" onChange={onChange} />
        <NoMatches onClear={onClear} />
      </>,
    );
    await user.type(searchBox('Search things'), 'c');
    expect(onChange).toHaveBeenLastCalledWith('abc');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe('My requests search bar', () => {
  const registry = () =>
    createRequestUiRegistry()
      .register(
        adapter('films', Clapperboard, [
          request('films', 'The Matrix', '1999', 'sam', 3),
          request('films', 'Arrival', '2016', 'alex', 2),
        ]),
      )
      .register(adapter('albums', Disc3, [request('albums', 'Discovery', 'Daft Punk', 'sam', 1)]));

  it('filters by title, artist and requester, works with the eye, and Clear restores', async () => {
    stubFetch({});
    const { user } = renderWithProviders(
      <MyRequestsView
        active={false}
        csrfToken="csrf-1"
        userId={1}
        isAdmin
        availableFeatures={new Set<string>()}
        registry={registry()}
      />,
    );
    const box = searchBox('Search requests');

    await user.type(box, '  DAFT ');
    expect(screen.getByText('Discovery')).toBeTruthy();
    expect(screen.queryByText('The Matrix')).toBeNull();

    await user.clear(box);
    await user.type(box, 'sam');
    expect(screen.getByText('The Matrix')).toBeTruthy();
    expect(screen.getByText('Discovery')).toBeTruthy();
    expect(screen.queryByText('Arrival')).toBeNull();

    await pick(user, 'films');
    expect(screen.getByText('The Matrix')).toBeTruthy();
    expect(screen.queryByText('Discovery')).toBeNull();

    await user.clear(box);
    await user.type(box, 'discovery');
    expect(screen.getByText('No matches')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(box.value).toBe('');
    expect(screen.getByText('The Matrix')).toBeTruthy();
    expect(screen.getByText('Arrival')).toBeTruthy();
    expect(screen.queryByText('Discovery')).toBeNull();
  });

  it('lets a long title take its own two lines under the chip', () => {
    stubFetch({});
    renderWithProviders(
      <MyRequestsView
        active={false}
        csrfToken="csrf-1"
        userId={1}
        availableFeatures={new Set<string>()}
        registry={registry()}
      />,
    );
    const title = screen.getByText('The Matrix');
    expect(title.className).toContain('line-clamp-2');
    expect(title.className).not.toContain('truncate');
    expect(title.parentElement?.className).toContain('flex-col');
  });
});

describe('Issues search bar', () => {
  const issue = (id: string, over: Partial<IssueSummary>): IssueSummary => ({
    provider: 'fake',
    id,
    title: 'The Matrix',
    issueType: 'video',
    status: 'open',
    message: 'Green tint',
    reportedBy: 'sam',
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: null,
    commentCount: 0,
    unread: false,
    target: null,
    ...over,
  });
  const routes = {
    'GET /api/issues': {
      providers: [],
      items: [
        issue('1', {}),
        issue('2', {
          title: 'Discovery',
          subtitle: 'Daft Punk',
          message: 'Track skips',
          reportedBy: 'alex',
        }),
      ],
    },
  };

  it('filters by title, subtitle, reporter and message, with a No matches state', async () => {
    stubFetch(routes);
    const { user } = renderWithProviders(<IssuesView active csrfToken="csrf-1" userId={1} isAdmin />);
    await screen.findByText('The Matrix');
    const box = searchBox('Search issues');

    for (const query of ['disco', 'daft', 'ALEX', ' skips ']) {
      await user.clear(box);
      await user.type(box, query);
      expect(screen.getByText('Discovery')).toBeTruthy();
      expect(screen.queryByText('The Matrix')).toBeNull();
    }

    await user.clear(box);
    await user.type(box, 'zzz');
    expect(screen.getByText('No matches')).toBeTruthy();
    expect(screen.queryByText('No issues reported')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('The Matrix')).toBeTruthy();
    expect(screen.getByText('Discovery')).toBeTruthy();

    await user.type(box, 'matrix');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('Discovery')).toBeTruthy();
  });

  it('does not truncate the row title to a single line', async () => {
    stubFetch(routes);
    renderWithProviders(<IssuesView active csrfToken="csrf-1" userId={1} />);
    const title = (await screen.findByText('The Matrix')) as HTMLElement;
    expect(title.className).toContain('line-clamp-2');
    expect(title.className).not.toContain('truncate');
    const row = title.parentElement;
    expect(row?.className).toContain('flex-col');
    expect(row?.firstElementChild?.firstElementChild?.className).toContain('flex-wrap');
  });
});

describe('Services tool row', () => {
  it('searches, narrows from the eye and reveals hidden services', async () => {
    stubFetch({
      'GET /api/services': {
        services: [
          service(1, 'Plex', 'media'),
          service(2, 'Navidrome', 'music'),
          service(3, 'Komga', 'books'),
        ],
      },
    });
    const { user } = renderWithProviders(
      <PreferencesProvider
        value={{
          preferences: { ...DEFAULT_USER_PREFERENCES, hiddenServices: ['komga'] },
          loading: false,
          error: null,
          setDensity: () => undefined,
          hideService: () => undefined,
          unhideService: () => undefined,
        }}
      >
        <ServicesView isAdmin={false} csrfToken="csrf-1" userId={1} />
      </PreferencesProvider>,
    );
    await screen.findByText('Plex');
    expect(screen.queryByText('Komga')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('group', { name: /categor/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /hidden/i })).toBeNull();

    const box = searchBox('Search services');
    await user.type(box, 'navi');
    expect(screen.queryByText('Plex')).toBeNull();
    expect(screen.getByText('Navidrome')).toBeTruthy();
    await user.clear(box);

    await pick(user, 'Music');
    expect(screen.queryByText('Plex')).toBeNull();
    expect(screen.getByText('Navidrome')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View options (1)' })).toBeTruthy();
    await pick(user, 'All');

    await pick(user, 'Show');
    expect(screen.getByText('Komga')).toBeTruthy();
    await pick(user, 'Hide');
    expect(screen.queryByText('Komga')).toBeNull();
    expect(screen.getByRole('button', { name: 'View options' })).toBeTruthy();
  });
});
