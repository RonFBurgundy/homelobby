// @vitest-environment happy-dom
import { Newspaper as FakeIcon } from 'lucide-react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type RecentRequestItem,
  type SeerrMediaDetail,
  type SeerrMediaItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { createDefaultDiscoverRegistry, type DiscoverRowProvider } from '../../../../discover';
import { DEFAULT_DISCOVER_PROVIDERS } from '../../../../discover/defaultProviders';
import { buildRecentRows, useRecentRequestsRow } from '../../../../discover/providers/recentRequests';
import { buildSeerrRows, useSeerrDiscover } from '../../../../discover/providers/seerr';
import { buildWatchlistRows, useWatchlistRow } from '../../../../discover/providers/watchlist';
import { FeaturesProvider } from '../../../../features';
import { libraryFormatsStore } from '../../../../hooks/useLibraryFormats';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { DiscoverWithTypeKeys, typeKey } from '../../../../test/discoverKeys';

// Reference direct imports so coverage tooling sees all 4 modules are exercised.
void DEFAULT_DISCOVER_PROVIDERS;
void buildRecentRows;
void useRecentRequestsRow;
void buildSeerrRows;
void useSeerrDiscover;
void buildWatchlistRows;
void useWatchlistRow;

const MEDIA_FEATURES = new Set<string>([FEATURE_IDS.moviesTv]);

const MOVIE_TRENDING: SeerrMediaItem = {
  id: 693134,
  mediaType: 'movie',
  title: 'Dune: Part Two',
  overview: 'Paul Atreides unites with the Fremen.',
  releaseDate: '2024-02-27',
  posterUrl: null,
  voteAverage: 8.3,
  status: 'unknown',
};

const TV_TRENDING: SeerrMediaItem = {
  id: 95396,
  mediaType: 'tv',
  title: 'Severance',
  overview: 'Mark leads a team.',
  releaseDate: '2022-02-18',
  posterUrl: null,
  voteAverage: 8.4,
  status: 'unknown',
};

const WATCHLIST_MOVIE: SeerrMediaItem = {
  id: 101,
  mediaType: 'movie',
  title: 'Blade Runner 2049',
  overview: 'A young blade runner.',
  releaseDate: '2017-10-06',
  posterUrl: null,
  voteAverage: 8.0,
  status: 'unknown',
};

const MOVIE_DETAIL: SeerrMediaDetail = {
  id: 693134,
  mediaType: 'movie',
  mediaDbId: null,
  title: 'Dune: Part Two',
  tagline: 'Long live the fighters.',
  overview: 'Paul Atreides unites with the Fremen.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '2024-02-27',
  runtime: 166,
  voteAverage: 8.3,
  genres: ['Sci-Fi'],
  status: 'unknown',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
};

const RECENT_MOVIE_REQ: RecentRequestItem = {
  id: 'seerr:1',
  sourceId: 'seerr',
  domain: 'movie',
  mediaType: 'movie',
  externalId: '329865',
  title: 'Arrival',
  subtitle: '2016',
  imageUrl: null,
  status: 'pending',
  requestedBy: 'alice',
  createdAt: '2026-03-01T00:00:00.000Z',
  group: null,
  book: null,
  canCancel: false,
  cancelRemovesRecordOnly: false,
};

const REQUEST_OPTIONS_MOVIE = {
  servers: [],
  selected: {
    serverId: null,
    profileId: null,
    rootFolder: null,
    languageProfileId: null,
    tags: [],
  },
  profiles: [],
  rootFolders: [],
  languageProfiles: [],
  tags: [],
  isAnime: false,
  canAdvanced: false,
  can4k: false,
  canRequestAsOtherUser: false,
  canBypassQuota: false,
  users: [],
};

function baseMediaRoutes() {
  return {
    'GET /api/banners': { banners: [] },
    'GET /api/taste/sources': { sources: [] },
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/stats/footer': { stats: [] },
    'GET /api/requests/recent': { items: [RECENT_MOVIE_REQ] },
    'GET /api/requests/recent?domain=media&mediaType=movie': { items: [RECENT_MOVIE_REQ] },
    'GET /api/watchlist': {
      provider: { id: 'plex', label: 'Plex', synced: true },
      items: [WATCHLIST_MOVIE],
      totalResults: 1,
      relink: null,
    },
    'GET /api/discover/recommendations': { configured: false, items: [], seeds: [] },
    'GET /api/requests/media/home': {
      configured: true,
      rows: [
        { key: 'trending', title: 'Trending', feed: 'trending', items: [MOVIE_TRENDING] },
        { key: 'tv', title: 'Popular TV', feed: 'tv', items: [TV_TRENDING] },
        { key: 'extra_sci_fi', title: 'Sci-Fi Picks', feed: 'trending', items: [WATCHLIST_MOVIE] },
      ],
    },
    'GET /api/requests/media/requests': {
      configured: true,
      requests: [],
      pageInfo: { pages: 1, page: 1, results: 0 },
    },
    'GET /api/requests/media/issues': { configured: true, issues: [] },
    'GET /api/requests/media/discover': {
      configured: true,
      feed: 'trending',
      query: '',
      page: 1,
      totalPages: 1,
      results: [MOVIE_TRENDING],
    },
    'GET /api/requests/media/genres/movie': { configured: true, mediaType: 'movie', genres: [] },
    'GET /api/requests/media/genres/tv': { configured: true, mediaType: 'tv', genres: [] },
    'GET /api/requests/media/networks': { configured: true, networks: [] },
    'GET /api/requests/media/studios': { configured: true, studios: [] },
    'GET /api/requests/media/detail/movie/693134': MOVIE_DETAIL,
    'GET /api/requests/media/detail/movie/101': {
      ...MOVIE_DETAIL,
      id: 101,
      title: 'Blade Runner 2049',
    },
    'GET /api/requests/media/detail/movie/329865': {
      ...MOVIE_DETAIL,
      id: 329865,
      title: 'Arrival',
    },
    'GET /api/requests/media/request-options?mediaType=movie': REQUEST_OPTIONS_MOVIE,
    'GET /api/onboarding/cards?placement=discover': { cards: [] },
    'GET /api/onboarding/cards?placement=movies': { cards: [] },
    'GET /api/onboarding/cards?placement=tv': { cards: [] },
  };
}

function renderMediaDiscover(props: Partial<Parameters<typeof DiscoverWithTypeKeys>[0]> = {}) {
  const onNavigate = props.onNavigate ?? vi.fn();
  return {
    onNavigate,
    ...renderWithProviders(
      <FeaturesProvider available={MEDIA_FEATURES}>
        <TitleActionsProvider
          csrfToken={props.csrfToken === undefined ? 'csrf-1' : props.csrfToken}
          userId={1}
          username="alice"
          isAdmin={false}
          navigate={onNavigate}
          initialSavedItems={[]}
          initialQuotas={[]}
          skipFetch
        >
          <DiscoverWithTypeKeys
            active={true}
            isAdmin={false}
            csrfToken="csrf-1"
            userId={1}
            username="alice"
            availableFeatures={MEDIA_FEATURES}
            onNavigate={onNavigate}
            {...props}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    ),
  };
}

/**
 * A card in the loaded "Recently requested" row. While loading, a skeleton with the same heading
 * stands in that slot, and the loaded row replaces its <section> rather than filling it. So the
 * section is looked up on every poll; one held across an await can be detached and stay empty.
 */
function findRecentCard(name: RegExp): Promise<HTMLElement> {
  return waitFor(() => {
    const section = screen.getByRole('heading', { name: 'Recently requested' }).closest('section');
    return within(section as HTMLElement).getByRole('button', { name });
  });
}

describe('Discover media providers (seerr, recentRequests, watchlist, defaultProviders)', () => {
  afterEach(async () => {
    cleanup();
    await libraryFormatsStore.flush();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders Seerr rows, opens title window on card click, and switches filter tabs via SeeMoreCard', async () => {
    stubFetch(baseMediaRoutes());
    const { user } = renderMediaDiscover();

    expect(await screen.findByText('Trending movies')).toBeTruthy();
    expect(await screen.findByText('Popular TV')).toBeTruthy();
    expect(await screen.findByText('Sci-Fi Picks')).toBeTruthy();

    // Card click opens the right title window, X closes it
    await user.click(await screen.findByRole('button', { name: 'Dune: Part Two' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('heading', { level: 3, name: 'Dune: Part Two' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // SeeMoreCard on TV row switches to TV tab
    await user.click(screen.getByRole('button', { name: 'Browse TV — Filter & genres' }));
    expect(typeKey('TV').getAttribute('aria-current')).toBe('page');

    // Switch back to All, then SeeMoreCard on movie row switches to Movies tab
    await user.click(typeKey('All'));
    await user.click(screen.getAllByRole('button', { name: 'Browse movies — Filter & genres' })[0]!);
    expect(typeKey('Movies').getAttribute('aria-current')).toBe('page');
  });

  it('renders Recently requested row, opens owned request detail, and navigates via SeeMoreCard', async () => {
    stubFetch(baseMediaRoutes());
    const onNavigate = vi.fn();
    const { user } = renderMediaDiscover({ onNavigate });

    expect(await screen.findByText('Recently requested')).toBeTruthy();

    // Clicking recent request card opens its detail window
    await user.click(await screen.findByRole('button', { name: /Arrival/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('heading', { level: 3, name: 'Arrival' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // SeeMoreCard navigates to requests
    await user.click(screen.getByRole('button', { name: 'My requests — View all requests' }));
    expect(onNavigate).toHaveBeenCalledWith('requests');
  });

  it('renders Plex watchlist, opens detail on card click, and handles relink Sign in again (success & error)', async () => {
    const assignMock = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign: assignMock },
    });

    const { calls } = stubFetch({
      ...baseMediaRoutes(),
      'GET /api/watchlist': {
        provider: { id: 'plex', label: 'Plex', synced: true },
        items: [WATCHLIST_MOVIE],
        totalResults: 1,
        relink: { id: 'plex', label: 'Plex' },
      },
      'POST /api/auth/logout': { ok: true },
    });

    const { user, unmount } = renderMediaDiscover();

    expect(await screen.findByText('Your Plex watchlist')).toBeTruthy();
    expect(screen.getByText(/Sign in with Plex again to keep your watchlist synced/)).toBeTruthy();

    // Watchlist card opens detail window
    await user.click(screen.getAllByRole('button', { name: 'Blade Runner 2049' })[0]!);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('heading', { level: 3, name: 'Blade Runner 2049' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: /^Close/i }));

    // Sign in again triggers POST /api/auth/logout with x-csrf-token and redirects
    await user.click(screen.getByRole('button', { name: 'Sign in again' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/auth/logout')).toBe(true);
    });
    const logoutCall = calls.find((c) => c.method === 'POST' && c.path === '/api/auth/logout')!;
    const headers = new Headers(logoutCall.init?.headers);
    expect(headers.get('x-csrf-token')).toBe('csrf-1');
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith('/'));
    unmount();

    // Empty watchlist with relink notice + logout error shows toast
    stubFetch({
      ...baseMediaRoutes(),
      'GET /api/watchlist': {
        provider: { id: 'plex', label: 'Plex', synced: false },
        items: [],
        totalResults: 0,
        relink: { id: 'plex', label: 'Plex' },
      },
      'POST /api/auth/logout': errorResponse(500, 'Logout failed'),
    });
    const { user: user2 } = renderMediaDiscover();
    const signInBtn = await screen.findByRole('button', { name: 'Sign in again' });
    await user2.click(signInBtn);
    expect(await screen.findByText("Couldn't sign you out — try again")).toBeTruthy();
  });

  it('handles empty and error states for seerr, recentRequests, and watchlist cleanly', async () => {
    stubFetch({
      ...baseMediaRoutes(),
      'GET /api/requests/recent': errorResponse(500, 'Recent failed'),
      'GET /api/watchlist': errorResponse(502, 'Watchlist failed'),
      'GET /api/requests/media/home': errorResponse(502, 'Seerr down'),
    });

    renderMediaDiscover();

    await waitFor(() => {
      expect(screen.queryByText('Recently requested')).toBeNull();
      expect(screen.queryByText('Your Plex watchlist')).toBeNull();
      expect(screen.queryByText('Trending movies')).toBeNull();
    });
  });

  /** A server whose rows, watchlist and recommendations say `pending` while the request exists. */
  function cancellableRoutes(statusAtLoad: 'unknown' | 'pending') {
    const state = { status: statusAtLoad as SeerrMediaItem['status'] };
    const movie = (): SeerrMediaItem => ({ ...WATCHLIST_MOVIE, status: state.status });
    return {
      ...baseMediaRoutes(),
      'GET /api/requests/recent': { items: [] },
      'GET /api/requests/recent?domain=media&mediaType=movie': { items: [] },
      'GET /api/watchlist': () => ({
        provider: { id: 'plex', label: 'Plex', synced: true },
        items: [movie()],
        totalResults: 1,
        relink: null,
      }),
      'GET /api/discover/recommendations': () => ({
        configured: true,
        items: [{ ...movie(), seedTitle: 'Arrival' }],
        seeds: [],
      }),
      'GET /api/requests/media/home': () => ({
        configured: true,
        rows: [{ key: 'trending', title: 'Trending', feed: 'trending', items: [movie()] }],
      }),
      'GET /api/requests/media/detail/movie/101': () => ({
        ...MOVIE_DETAIL,
        id: 101,
        title: 'Blade Runner 2049',
        status: state.status,
      }),
      'POST /api/requests/media': () => {
        state.status = 'pending';
        return { ok: true, requestId: 42, status: 'pending', canCancel: true };
      },
      'DELETE /api/requests/item/seerr/seerr%3A42': () => {
        state.status = 'unknown';
        return { ok: true };
      },
    };
  }

  async function requestThenCancel(
    user: ReturnType<typeof renderWithProviders>['user'],
  ): Promise<void> {
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Request movie' }));
    await screen.findByText('Request submitted.');
    expect((await screen.findAllByRole('img', { name: 'Requested', hidden: true })).length).toBeGreaterThan(0);
    await user.click(await within(dialog).findByRole('button', { name: 'More request options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Cancel request' }));
    await user.click(screen.getByRole('menuitem', { name: 'Are you sure?' }));
    await screen.findByText('Request cancelled.');
    await user.click(within(dialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  it('cards are not left Requested after a request is cancelled from their title window', async () => {
    const { calls } = stubFetch(cancellableRoutes('unknown'));
    const { user } = renderMediaDiscover();
    await screen.findByText('Trending movies');
    await screen.findByText('Your Plex watchlist');

    await user.click(screen.getAllByRole('button', { name: 'Blade Runner 2049' })[0]!);
    await requestThenCancel(user);

    await waitFor(() => expect(screen.queryAllByRole('img', { name: 'Requested' })).toHaveLength(0));
    expect(
      calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    ).toEqual(['/api/requests/item/seerr/seerr%3A42']);
  });

  it('cards that loaded as Requested are reloaded after the request is cancelled', async () => {
    const routes = cancellableRoutes('pending');
    const { calls } = stubFetch({
      ...routes,
      'GET /api/requests/recent': {
        items: [{ ...RECENT_MOVIE_REQ, id: 'seerr:42', externalId: '101', title: 'Blade Runner 2049', canCancel: true }],
      },
      'DELETE /api/requests/item/seerr/seerr%3A42': routes['DELETE /api/requests/item/seerr/seerr%3A42'],
    });
    const { user } = renderMediaDiscover();
    await screen.findByText('Your Plex watchlist');
    await waitFor(() => expect(screen.getAllByRole('img', { name: 'Requested' }).length).toBeGreaterThanOrEqual(2));
    const watchlistLoads = (): number => calls.filter((c) => c.path === '/api/watchlist').length;
    const before = watchlistLoads();

    await user.click(await findRecentCard(/Blade Runner 2049/));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('heading', { level: 3, name: 'Blade Runner 2049' });
    const direct = within(dialog).queryByRole('button', { name: 'Cancel request' });
    if (direct === null) {
      await user.click(await within(dialog).findByRole('button', { name: 'More request options' }));
    }
    await user.click(direct ?? (await screen.findByRole('menuitem', { name: 'Cancel request' })));
    await user.click(
      screen.queryByRole('menuitem', { name: 'Are you sure?' }) ??
        screen.getByRole('button', { name: 'Are you sure?' }),
    );
    await screen.findByText('Request cancelled.');
    await user.click(within(dialog).getByRole('button', { name: /^Close/i }));

    await waitFor(() => expect(watchlistLoads()).toBeGreaterThan(before));
    const watchlist = await screen.findByRole('heading', { name: 'Your Plex watchlist' });
    await waitFor(() =>
      expect(within(watchlist.closest('section') as HTMLElement).queryByRole('img', { name: 'Requested' })).toBeNull(),
    );
  });

  describe.each(['All', 'Movies'] as const)('Recently requested on the %s tab', (tab) => {
    it('drops a request cancelled from the title window it opened, keeping the rest of the row', async () => {
      const kept = { ...RECENT_MOVIE_REQ, requestedByViewer: true };
      const doomed = {
        ...RECENT_MOVIE_REQ,
        id: 'seerr:42',
        externalId: '101',
        title: 'Blade Runner 2049',
        canCancel: true,
      };
      let items = [doomed, kept];
      const recent = () => ({ items });
      const { calls } = stubFetch({
        ...cancellableRoutes('pending'),
        'GET /api/requests/recent': recent,
        'GET /api/requests/recent?fresh=true': recent,
        'GET /api/requests/recent?domain=media&mediaType=movie': recent,
        'GET /api/requests/recent?domain=media&mediaType=movie&fresh=true': recent,
        'DELETE /api/requests/item/seerr/seerr%3A42': () => {
          items = [kept];
          return { ok: true };
        },
      });
      const { user } = renderMediaDiscover();
      await screen.findByRole('heading', { name: 'Recently requested' });
      if (tab === 'Movies') await user.click(typeKey(tab));

      const keptCard = await findRecentCard(/Arrival/);
      await user.click(await findRecentCard(/Blade Runner 2049/));
      const dialog = await screen.findByRole('dialog');
      const direct = await within(dialog).findByRole('button', { name: /^(Cancel request|More request options)$/ });
      await user.click(direct);
      const menuItem = screen.queryByRole('menuitem', { name: 'Cancel request' });
      if (menuItem !== null) await user.click(menuItem);
      await user.click(
        screen.queryByRole('menuitem', { name: 'Are you sure?' }) ??
          screen.getByRole('button', { name: 'Are you sure?' }),
      );
      await screen.findByText('Request cancelled.');
      await user.click(within(dialog).getByRole('button', { name: /^Close/i }));

      const section = keptCard.closest('section') as HTMLElement;
      await waitFor(() => expect(within(section).queryByRole('button', { name: /Blade Runner 2049/ })).toBeNull());
      // Reloaded in place: the surviving card was never unmounted.
      expect(within(section).getByRole('button', { name: /Arrival/ })).toBe(keptCard);
      const del = calls.filter((c) => c.method === 'DELETE');
      expect(del.map((c) => c.path)).toEqual(['/api/requests/item/seerr/seerr%3A42']);
      expect(new Headers(del[0]!.init?.headers).get('x-csrf-token')).toBe('csrf-1');
    });
  });

  it('a Movies tab card is not left Requested after its request is cancelled', async () => {
    const { calls } = stubFetch(cancellableRoutes('unknown'));
    const { user } = renderMediaDiscover();
    await screen.findByText('Trending movies');
    await user.click(typeKey('Movies'));

    await user.click((await screen.findAllByRole('button', { name: 'Blade Runner 2049' }))[0]!);
    await requestThenCancel(user);

    await waitFor(() => expect(screen.queryAllByRole('img', { name: 'Requested' })).toHaveLength(0));
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });

  it('Invariant 7: renders a fake extra provider registered in the registry with no core change', async () => {
    stubFetch(baseMediaRoutes());
    const registry = createDefaultDiscoverRegistry();
    const fakeProvider: DiscoverRowProvider = {
      id: 'fake-extra',
      order: 99,
      declaredSlots: [
        { key: 'fake_extra_row', title: 'Fake Extra Row', density: 'poster', likelyPresent: false },
      ],
      useProvider() {
        return {
          load: { start: () => Promise.resolve(['Item A']), apply: () => undefined },
          configured: true,
          view: { items: ['Item A'] },
          buildRows: () => [
            {
              key: 'fake_extra_row',
              title: 'Fake Extra Row',
              render: (isFocused, registerRow) => (
                <section
                  key="fake_extra_row"
                  ref={(el) => registerRow('fake_extra_row', el)}
                  data-focused={isFocused ? 'true' : 'false'}
                >
                  <h2>Fake Extra Row</h2>
                  <button type="button" onClick={() => undefined}>
                    Fake Extra Card
                  </button>
                </section>
              ),
            },
          ],
        };
      },
      filters: [
        {
          id: 'fake-extra',
          label: 'Fake Extra',
          icon: FakeIcon,
          order: 99,
          recentScope: { domain: 'media', mediaType: 'movie' },
          searchPlaceholder: 'Search Fake Extra…',
          render: () => <div>Fake Extra Filter Body</div>,
          activeRowKeys: () => [],
        },
      ],
    };
    const unregister = registry.register(fakeProvider);

    try {
      const { user } = renderMediaDiscover({ registry });
      expect(await screen.findByRole('heading', { name: 'Fake Extra Row' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Fake Extra Card' })).toBeTruthy();

      await user.click(typeKey('Fake Extra'));
      expect(await screen.findByText('Fake Extra Filter Body')).toBeTruthy();
    } finally {
      unregister();
    }
  });
});
