// @vitest-environment happy-dom
import type { UserEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type AudiobookItem,
  type BookItem,
  type MusicDiscoveryItem,
  type SeerrMediaDetail,
  type SeerrMediaItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import {
  CollectionPageView,
  CollectionUnavailableView,
  encodeNameEntity,
  getBrowseSource,
} from '../../../browse';
import { createDefaultDetailRegistry, DetailHost, useDetailHost } from '../../../../detail';
import { libraryFormatsStore } from '../../../../hooks/useLibraryFormats';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { DiscoverCustomizeModal } from '../../../views/DiscoverCustomizeModal';
import { DiscoverWithTypeKeys, typeKey } from '../../../../test/discoverKeys';

const ALL_FEATURES = new Set<string>([
  FEATURE_IDS.moviesTv,
  FEATURE_IDS.music,
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
  FEATURE_IDS.comics,
  FEATURE_IDS.podcasts,
  FEATURE_IDS.issues,
  FEATURE_IDS.stats,
]);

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

const MOVIE_POPULAR: SeerrMediaItem = {
  id: 101,
  mediaType: 'movie',
  title: 'Blade Runner 2049',
  overview: 'A young blade runner.',
  releaseDate: '2017-10-06',
  posterUrl: null,
  voteAverage: 8.0,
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

const TV_POPULAR: SeerrMediaItem = {
  id: 83867,
  mediaType: 'tv',
  title: 'Andor',
  overview: 'Rebel spy.',
  releaseDate: '2022-09-21',
  posterUrl: null,
  voteAverage: 8.5,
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

const BOOK_DUNE: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  seriesName: 'Dune Chronicles',
  seriesPosition: 1,
  hasAudiobook: false,
};

const AUDIOBOOK_DUNE: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Dune Messiah',
  subtitle: null,
  authors: ['Frank Herbert'],
  narrators: ['Scott Brick'],
  seriesName: 'Dune Chronicles #2',
  genres: ['Sci-Fi'],
  publishedYear: '1969',
  description: 'Second novel.',
  durationSeconds: 3200,
  numChapters: 10,
  coverUrl: '/api/audiobooks/ab-1/cover',
  addedAt: '2026-01-10T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-1/download',
  hasEbook: false,
};

const MUSIC_ALBUM: MusicDiscoveryItem = {
  id: 'alb-1',
  itemType: 'album',
  title: 'Dune Sketchbook',
  artist: 'Hans Zimmer',
  album: 'Dune Sketchbook',
  coverUrl: null,
  releaseDate: '2021-09-03',
  status: null,
  requestStatus: null,
  albumDiscoveryId: 'alb-1',
  artistDiscoveryId: 'art-1',
};

function baseDiscoverRoutes() {
  return {
    'GET /api/banners': { banners: [] },
    'GET /api/taste/sources': { sources: [] },
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/stats/footer': { stats: [] },
    'GET /api/requests/recent': { items: [] },
    'GET /api/watchlist': {
      provider: { id: 'plex', label: 'Plex', synced: false },
      items: [],
      totalResults: 0,
      relink: null,
    },
    'GET /api/discover/recommendations': { configured: false, items: [], seeds: [] },
    'GET /api/requests/media/home': {
      configured: true,
      rows: [
        {
          key: 'trending',
          title: 'Trending',
          feed: 'trending',
          items: [MOVIE_TRENDING, TV_TRENDING],
        },
        { key: 'movies', title: 'Popular Movies', feed: 'movies', items: [MOVIE_POPULAR] },
        { key: 'tv', title: 'Popular TV', feed: 'tv', items: [TV_POPULAR] },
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
    'GET /api/requests/media/discover?mediaType=movie&feed=trending&page=1': {
      configured: true,
      feed: 'trending',
      query: '',
      page: 1,
      totalPages: 1,
      results: [MOVIE_TRENDING],
    },
    'GET /api/requests/media/discover?mediaType=movie&feed=popular&page=1': {
      configured: true,
      feed: 'movies',
      query: '',
      page: 1,
      totalPages: 1,
      results: [MOVIE_POPULAR],
    },
    'GET /api/requests/media/discover?mediaType=movie&feed=upcoming&page=1': {
      configured: true,
      feed: 'upcoming_movies',
      query: '',
      page: 1,
      totalPages: 1,
      results: [],
    },
    'GET /api/requests/media/discover?mediaType=tv&feed=trending&page=1': {
      configured: true,
      feed: 'trending',
      query: '',
      page: 1,
      totalPages: 1,
      results: [TV_TRENDING],
    },
    'GET /api/requests/media/discover?mediaType=tv&feed=popular&page=1': {
      configured: true,
      feed: 'tv',
      query: '',
      page: 1,
      totalPages: 1,
      results: [],
    },
    'GET /api/requests/media/discover?mediaType=tv&feed=upcoming&page=1': {
      configured: true,
      feed: 'upcoming_tv',
      query: '',
      page: 1,
      totalPages: 1,
      results: [],
    },
    'GET /api/requests/media/genres/movie': { configured: true, mediaType: 'movie', genres: [] },
    'GET /api/requests/media/genres/tv': { configured: true, mediaType: 'tv', genres: [] },
    'GET /api/requests/media/networks': { configured: true, networks: [] },
    'GET /api/requests/media/studios': { configured: true, studios: [] },
    'GET /api/requests/music/for-me': {
      configured: true,
      rows: [
        {
          key: 'music-for-you',
          title: 'Picked for you',
          kind: 'albums',
          items: [MUSIC_ALBUM],
        },
      ],
      setup: null,
    },
    'GET /api/account/music/favorite-artists': { artists: [], genres: [], onboardingDone: true },
    'GET /api/taste/map?window=all': { configured: false, nodes: [], edges: [] },
    'GET /api/books?feed=new': {
      configured: true,
      feed: 'new',
      query: '',
      books: [BOOK_DUNE],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books?feed=hot': {
      configured: true,
      feed: 'hot',
      query: '',
      books: [BOOK_DUNE],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/requests/books/discover': { configured: false, rows: [] },
    'GET /api/audiobooks?sort=newest&limit=16': {
      configured: true,
      items: [AUDIOBOOK_DUNE],
      total: 1,
    },
    'GET /api/comics/recent?limit=20': { configured: false, items: [] },
    'GET /api/podcasts/recent-episodes?limit=20': { configured: false, items: [] },
    'GET /api/onboarding/cards?placement=discover': { cards: [] },
    'GET /api/onboarding/cards?placement=discover%3Amusic': { cards: [] },
    'GET /api/onboarding/cards?placement=discover%3Abooks': { cards: [] },
    'GET /api/onboarding/cards?placement=movies': { cards: [] },
    'GET /api/onboarding/cards?placement=tv': { cards: [] },
    'GET /api/onboarding/cards?placement=music': { cards: [] },
    'GET /api/onboarding/cards?placement=books': { cards: [] },
    'POST /api/library/formats': { results: {}, itemResults: [], itemMatches: [], indexedAt: {} },
  };
}

function renderDiscover(
  props: Partial<Parameters<typeof DiscoverWithTypeKeys>[0]> = {},
) {
  return renderWithProviders(
    <FeaturesProvider available={ALL_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={props.onNavigate ?? vi.fn()}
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
          availableFeatures={ALL_FEATURES}
          onNavigate={vi.fn()}
          {...props}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

/** "Customize rows…" is the last item of the All eye. */
async function openCustomize(user: UserEvent): Promise<void> {
  await user.click(screen.getByRole('button', { name: /^Filters/ }));
  await user.click(screen.getByRole('button', { name: 'Customize rows…' }));
}

describe('DiscoverView controls, search, customize modal, and browse pages', () => {
  afterEach(async () => {
    cleanup();
    await libraryFormatsStore.flush();
    vi.unstubAllGlobals();
  });

  it('switches filter tabs (All / Movies / TV / Music / Books / Audiobooks) and updates displayed rows', async () => {
    stubFetch(baseDiscoverRoutes());
    const { user } = renderDiscover();

    expect(await screen.findByText('Trending movies')).toBeTruthy();

    await user.click(typeKey('Movies'));
    expect(await screen.findByRole('button', { name: 'Blade Runner 2049' })).toBeTruthy();

    await user.click(typeKey('TV'));
    expect(await screen.findByRole('button', { name: 'Severance' })).toBeTruthy();

    await user.click(typeKey('Music'));
    expect(
      await screen.findByRole('button', { name: 'View album details for Dune Sketchbook' }),
    ).toBeTruthy();

    await user.click(typeKey('Books'));
    expect((await screen.findAllByRole('button', { name: 'Dune' })).length).toBeGreaterThan(0);

    await user.click(typeKey('Audiobooks'));
    expect(await screen.findByRole('button', { name: 'Dune Messiah' })).toBeTruthy();

    await user.click(typeKey('All'));
    expect(await screen.findByText('Trending movies')).toBeTruthy();
  });

  it('searches across domains, narrows results via search domain chips, and clears search', async () => {
    stubFetch({
      ...baseDiscoverRoutes(),
      'GET /api/requests/media?q=dune': {
        configured: true,
        feed: 'trending',
        query: 'dune',
        page: 1,
        totalPages: 1,
        results: [MOVIE_TRENDING],
      },
      'GET /api/requests/media/discover?query=dune&page=1': {
        configured: true,
        feed: 'trending',
        query: 'dune',
        page: 1,
        totalPages: 1,
        results: [MOVIE_TRENDING],
      },
      'GET /api/requests/music/search?q=dune': {
        configured: true,
        query: 'dune',
        artists: [],
        albums: [MUSIC_ALBUM],
        tracks: [],
      },
      'GET /api/requests/music/library/albums?q=dune&limit=24': {
        configured: false,
        items: [],
        hasMore: false,
      },
      'GET /api/requests/music/library/artists?q=dune&limit=24': {
        configured: false,
        items: [],
        hasMore: false,
      },
      'GET /api/books?feed=all&q=dune': {
        configured: true,
        feed: 'all',
        query: 'dune',
        books: [BOOK_DUNE],
        hasMore: false,
        nextOffset: null,
      },
      'GET /api/audiobooks?q=dune&limit=16': {
        configured: true,
        items: [AUDIOBOOK_DUNE],
        total: 1,
      },
      'GET /api/audiobooks?q=dune': {
        configured: true,
        items: [AUDIOBOOK_DUNE],
        total: 1,
      },
      'GET /api/requests/books/search?q=dune': {
        configured: false,
        query: 'dune',
        source: 'openlibrary',
        results: [],
      },
      'GET /api/comics?q=dune&limit=16': {
        configured: false,
        items: [],
        hasMore: false,
        libraries: [],
      },
      'GET /api/podcasts?q=dune&limit=16': {
        configured: false,
        items: [],
        hasMore: false,
      },
      'GET /api/people/search?q=dune': { people: [], sources: [] },
    });

    const { user } = renderDiscover();
    await screen.findByText('Trending movies');

    const searchInput = screen.getByRole('searchbox', {
      name: /Search movies, TV, music, books, comics & podcasts/i,
    });
    await user.type(searchInput, 'dune');

    expect(await screen.findByRole('button', { name: 'Dune: Part Two' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Dune' })).toBeTruthy();

    // Narrow to Books domain chip
    await user.click(screen.getByRole('button', { name: /^Books \(/ }));
    expect(screen.queryByRole('button', { name: 'Dune: Part Two' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Dune' })).toBeTruthy();

    // Clear search button restores the Discover feed
    await user.click(screen.getAllByRole('button', { name: 'Clear search' })[0]!);
    expect(await screen.findByText('Trending movies')).toBeTruthy();
    expect((searchInput as HTMLInputElement).value).toBe('');
  });

  it('opens DiscoverCustomizeModal, reorders/hides rows, saves PUT layout, and resets defaults', async () => {
    const { calls } = stubFetch({
      ...baseDiscoverRoutes(),
      'PUT /api/account/discover-layout': {
        rows: [
          { key: 'movies', hidden: false },
          { key: 'trending_movies', hidden: true },
        ],
      },
    });

    const { user } = renderDiscover();
    await screen.findByText('Trending movies');

    await openCustomize(user);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Customize Discover rows' })).toBeTruthy();

    // Move Popular Movies up and hide Trending movies
    await user.click(await within(dialog).findByRole('button', { name: 'Move Popular Movies up' }));
    await user.click(within(dialog).getByRole('button', { name: 'Hide Trending movies' }));
    expect(within(dialog).getByRole('button', { name: 'Show Trending movies' })).toBeTruthy();

    // Save layout sends PUT /api/account/discover-layout
    await user.click(within(dialog).getByRole('button', { name: 'Save layout' }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'PUT' && c.path === '/api/account/discover-layout'),
      ).toBe(true);
    });
    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/account/discover-layout',
    )!;
    const savedBody = JSON.parse(String(putCall.init?.body)) as {
      rows: Array<{ key: string; hidden: boolean }>;
    };
    expect(savedBody.rows[0]?.key).toBe('popular_movies');
    expect(savedBody.rows.find((r) => r.key === 'trending_movies')?.hidden).toBe(true);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Re-open customize modal and test Reset defaults
    await openCustomize(user);
    const dialog2 = await screen.findByRole('dialog');
    await user.click(within(dialog2).getByRole('button', { name: 'Reset defaults' }));
    expect(within(dialog2).getByRole('button', { name: 'Hide Trending movies' })).toBeTruthy();
  });

  it('supports DiscoverCustomizeModal error display and close', async () => {
    const onReset = vi.fn();
    const onSave = vi.fn();
    const onClose = vi.fn();
    const { user } = renderWithProviders(
      <DiscoverCustomizeModal
        open={true}
        rows={[{ key: 'trending_movies', title: 'Trending Movies' }]}
        draftPrefs={[{ key: 'trending_movies', hidden: false }]}
        saving={false}
        error="Could not save layout."
        onMove={vi.fn()}
        onToggleHidden={vi.fn()}
        onReset={onReset}
        onSave={onSave}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('Could not save layout.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('renders CollectionPageView with Load more paging, opens a card window, and renders CollectionUnavailableView', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/media/network/49?page=1': {
        network: { id: 49, name: 'HBO', logoUrl: null },
        page: 1,
        totalPages: 2,
        results: [TV_TRENDING],
      },
      'GET /api/requests/media/network/49?page=2': {
        network: { id: 49, name: 'HBO', logoUrl: null },
        page: 2,
        totalPages: 2,
        results: [{ ...MOVIE_POPULAR, id: 202, mediaType: 'tv', title: 'Succession' }],
      },
      'GET /api/requests/media/detail/tv/95396': {
        ...MOVIE_DETAIL,
        id: 95396,
        mediaType: 'tv',
        title: 'Severance',
      },
      'GET /api/requests/media/request-options?mediaType=tv': {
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
      },
    });

    function BrowseHarness() {
      const detailHost = useDetailHost();
      const detailRegistry = useState(() => createDefaultDetailRegistry())[0];
      const source = getBrowseSource('seerr-networks')!;
      return (
        <FeaturesProvider available={ALL_FEATURES}>
          <TitleActionsProvider
            csrfToken="csrf-1"
            userId={1}
            username="alice"
            isAdmin={false}
            navigate={vi.fn()}
            initialSavedItems={[]}
            initialQuotas={[]}
            skipFetch
          >
            <CollectionPageView
              source={source}
              entityId="49"
              host={{ openDetail: detailHost.openDetail }}
            />
            <DetailHost
              registry={detailRegistry}
              state={detailHost}
              csrfToken="csrf-1"
              isAdmin={false}
              onNavigate={vi.fn()}
            />
          </TitleActionsProvider>
        </FeaturesProvider>
      );
    }

    const { user, unmount } = renderWithProviders(<BrowseHarness />);

    expect(await screen.findByRole('heading', { level: 1, name: 'HBO' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Severance' })).toBeTruthy();

    // Load more page 2
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('button', { name: 'Succession' })).toBeTruthy();
    expect(
      calls.some((c) => c.method === 'GET' && c.url === '/api/requests/media/network/49?page=2'),
    ).toBe(true);

    // Card opens detail window
    await user.click(screen.getByRole('button', { name: 'Severance' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('heading', { level: 3, name: 'Severance' })).toBeTruthy();
    unmount();

    // Unavailable collection view
    renderWithProviders(<CollectionUnavailableView message="This collection is not available." />);
    expect(screen.getByRole('alert').textContent).toContain('This collection is not available.');
    expect(screen.getByRole('button', { name: 'Back to Discover' })).toBeTruthy();
  });

  it('opens the series browse page when navigating from "Series: ..." and shows series items', async () => {
    stubFetch({
      ...baseDiscoverRoutes(),
      'GET /api/books?q=Dune+Chronicles': {
        configured: true,
        feed: 'all',
        query: 'Dune Chronicles',
        books: [BOOK_DUNE],
        hasMore: false,
        nextOffset: null,
      },
      'GET /api/audiobooks?q=Dune+Chronicles&limit=100': {
        configured: true,
        items: [AUDIOBOOK_DUNE],
        total: 1,
      },
      'GET /api/requests/books/search?q=Dune+Chronicles': {
        configured: false,
        query: 'Dune Chronicles',
        source: 'openlibrary',
        results: [],
      },
      'GET /api/books?q=Frank+Herbert': {
        configured: true,
        feed: 'all',
        query: 'Frank Herbert',
        books: [BOOK_DUNE],
        hasMore: false,
        nextOffset: null,
      },
    });

    const entityId = encodeNameEntity('Dune Chronicles');
    const { user } = renderDiscover({
      browse: { sourceId: 'book-series', entityId },
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Dune Chronicles' }),
    ).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Dune' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Dune Messiah' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Dune' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'Dune' })).toBeTruthy();
  });

  it('shows error state and Retry button in CollectionPageView when page load fails', async () => {
    stubFetch({
      'GET /api/requests/media/network/49?page=1': errorResponse(502, 'Seerr error'),
    });
    const source = getBrowseSource('seerr-networks')!;
    renderWithProviders(
      <CollectionPageView source={source} entityId="49" host={{ openDetail: vi.fn() }} />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Seerr error');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
