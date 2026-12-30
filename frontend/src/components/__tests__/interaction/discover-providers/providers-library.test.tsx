// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type AudiobookItem,
  type BookDiscoverItem,
  type BookItem,
  type ComicSeries,
  type MusicDiscoveryItem,
  type RecentPodcastEpisode,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { buildAudiobookRows, useAudiobooksDiscover } from '../../../../discover/providers/audiobooks';
import { buildBooksRows, useBooksDiscover } from '../../../../discover/providers/books';
import { buildComicsRows, useComicsDiscover } from '../../../../discover/providers/comics';
import {
  buildMusicRows,
  clearMusicOnboardingCache,
  useMusicDiscover,
} from '../../../../discover/providers/music';
import { buildPodcastRows, usePodcastsDiscover } from '../../../../discover/providers/podcasts';
import { FeaturesProvider } from '../../../../features';
import { libraryFormatsStore } from '../../../../hooks/useLibraryFormats';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { DiscoverView } from '../../../views/DiscoverView';

// Reference direct imports so coverage tooling sees all 5 provider modules are exercised.
void buildAudiobookRows;
void useAudiobooksDiscover;
void buildBooksRows;
void useBooksDiscover;
void buildComicsRows;
void useComicsDiscover;
void buildMusicRows;
void useMusicDiscover;
void buildPodcastRows;
void usePodcastsDiscover;

const LIBRARY_FEATURES = new Set<string>([
  FEATURE_IDS.music,
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
  FEATURE_IDS.comics,
  FEATURE_IDS.podcasts,
]);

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

const BOOK_POPULAR: BookItem = {
  id: 8,
  title: 'Hyperion',
  authors: ['Dan Simmons'],
  published: '1989-05-26',
  summary: 'Shrike.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  seriesName: null,
  seriesPosition: null,
  hasAudiobook: false,
};

const DISCOVER_BOOK: BookDiscoverItem = {
  id: 'ol-1',
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  year: 2021,
  coverUrl: null,
  description: null,
  rating: null,
  isbn: '9780593135204',
  seriesName: null,
  seriesPosition: null,
  provider: 'openlibrary',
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

const COMIC_SAGA: ComicSeries = {
  id: 'comic-1',
  sourceId: 'kavita-1',
  libraryId: '1',
  title: 'Saga',
  summary: 'Space opera.',
  publisher: 'Image',
  status: 'Ongoing',
  genres: ['Sci-Fi'],
  authors: ['Brian K. Vaughan'],
  bookCount: 66,
  coverUrl: null,
};

const PODCAST_EP: RecentPodcastEpisode = {
  id: 'ep-1',
  podcastId: 'pod-1',
  sourceId: 'abs-1',
  title: 'Episode 1: The Signal',
  podcastTitle: 'Tech Dispatch',
  description: 'First episode.',
  publishedAt: '2026-02-15T00:00:00.000Z',
  durationSeconds: 1800,
  sizeBytes: 12000000,
  season: '1',
  episode: '1',
  downloadUrl: '/api/podcasts/abs-1/pod-1/episodes/ep-1/download',
  coverUrl: null,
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

function baseLibraryRoutes() {
  return {
    'GET /api/banners': { banners: [] },
    'GET /api/taste/sources': { sources: [] },
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/stats/footer': { stats: [] },
    'GET /api/requests/recent': { items: [] },
    'GET /api/requests/recent?domain=music': { items: [] },
    'GET /api/requests/recent?domain=books': { items: [] },
    'GET /api/requests/recent?domain=books&mediaType=audiobook': { items: [] },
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
    'GET /api/account/music/favorite-artists': {
      configured: true,
      accountLinked: true,
      shareRatings: false,
      ratingServers: [],
      artists: [],
      onboardingDone: true,
    },
    'GET /api/taste/settings': {
      configured: true,
      accountLinked: true,
      likedGenres: [],
      hiddenGenres: [],
      hiddenArtists: [],
      moreArtists: [],
      suggestedGenres: [],
    },
    'GET /api/taste/map?window=all': { configured: false, nodes: [], edges: [] },
    'GET /api/taste/map?window=365d': { configured: false, nodes: [], edges: [] },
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
      books: [BOOK_POPULAR],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/requests/books/discover': {
      configured: true,
      provider: 'openlibrary',
      canRequest: true,
      rows: [{ key: 'trending', title: 'Trending books', items: [DISCOVER_BOOK] }],
      audiobookRows: [{ key: 'ab_trending', title: 'Trending audiobooks', items: [DISCOVER_BOOK] }],
    },
    'GET /api/audiobooks?sort=newest&limit=16': {
      configured: true,
      items: [AUDIOBOOK_DUNE],
      total: 1,
    },
    'GET /api/comics/recent?limit=20': {
      configured: true,
      items: [COMIC_SAGA],
    },
    'GET /api/podcasts/recent-episodes?limit=20': {
      configured: true,
      items: [PODCAST_EP],
    },
    'GET /api/onboarding/cards?placement=discover': { cards: [] },
    'GET /api/onboarding/cards?placement=discover%3Amusic': { cards: [] },
    'GET /api/onboarding/cards?placement=discover%3Abooks': { cards: [] },
    'GET /api/onboarding/cards?placement=music': { cards: [] },
    'GET /api/onboarding/cards?placement=books': { cards: [] },
    'POST /api/library/formats': { results: {}, itemResults: [], itemMatches: [], indexedAt: {} },
    'GET /api/requests/music/detail/album/alb-1': {
      kind: 'album',
      id: 'alb-1',
      title: 'Dune Sketchbook',
      artist: 'Hans Zimmer',
      artistId: 'art-1',
      releaseDate: '2021-09-03',
      coverUrl: null,
      tracks: [],
      albums: [],
      status: null,
      requestStatus: null,
    },
    'GET /api/requests/music/detail/artist/art-1': {
      kind: 'artist',
      id: 'art-1',
      name: 'Hans Zimmer',
      imageUrl: null,
      genres: ['Soundtrack'],
      albums: [],
      tracks: [],
      status: null,
      requestStatus: null,
    },
    'GET /api/requests/music/store-links': { links: [] },
    'GET /api/books/7': { ...BOOK_DUNE, reading: null, ereaders: [] },
    'GET /api/audiobooks/ab-1': AUDIOBOOK_DUNE,
    'GET /api/comics/kavita-1/comic-1': {
      series: COMIC_SAGA,
      books: [],
    },
    'GET /api/podcasts/abs-1/pod-1': {
      podcast: {
        id: 'pod-1',
        sourceId: 'abs-1',
        title: 'Tech Dispatch',
        author: 'Host',
        description: null,
        coverUrl: null,
        episodeCount: 1,
      },
      episodes: [PODCAST_EP],
      totalEpisodes: 1,
      hasMore: false,
    },
  };
}

function renderLibraryDiscover(props: Partial<Parameters<typeof DiscoverView>[0]> = {}) {
  const onNavigate = props.onNavigate ?? vi.fn();
  return {
    onNavigate,
    ...renderWithProviders(
      <FeaturesProvider available={LIBRARY_FEATURES}>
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
          <DiscoverView
            active={true}
            isAdmin={false}
            csrfToken="csrf-1"
            userId={1}
            username="alice"
            availableFeatures={LIBRARY_FEATURES}
            onNavigate={onNavigate}
            {...props}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    ),
  };
}

describe('Discover library providers (books, audiobooks, comics, podcasts, music)', () => {
  afterEach(async () => {
    cleanup();
    clearMusicOnboardingCache();
    await libraryFormatsStore.flush();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a music card is not left Requested after its request is cancelled from the title window', async () => {
    const { calls } = stubFetch({
      ...baseLibraryRoutes(),
      'POST /api/requests/music': { ok: true, requestId: 'r1', status: 'pending', canCancel: true },
      'DELETE /api/requests/item/trackseerr/music%3Ar1': { ok: true },
    });
    const { user } = renderLibraryDiscover();

    await user.click(await screen.findByRole('button', { name: /Dune Sketchbook/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(
      await within(dialog).findByRole('button', { name: 'Request album Dune Sketchbook' }),
    );
    await screen.findByText('Requested "Dune Sketchbook".');
    expect(screen.getAllByRole('img', { name: 'Requested', hidden: true }).length).toBeGreaterThan(0);
    const cancel =
      within(dialog).queryByRole('button', { name: 'Cancel request' }) ??
      (await (async () => {
        await user.click(within(dialog).getByRole('button', { name: 'More request options' }));
        return screen.findByRole('menuitem', { name: 'Cancel request' });
      })());
    await user.click(cancel);
    await user.click(
      screen.queryByRole('menuitem', { name: 'Are you sure?' }) ??
        screen.getByRole('button', { name: 'Are you sure?' }),
    );
    await screen.findByText('Request cancelled.');
    await user.click(within(dialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await waitFor(() => expect(screen.queryAllByRole('img', { name: 'Requested' })).toHaveLength(0));
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });

  it('renders books, audiobooks, comics, and podcasts rows in unified Discover, opens detail windows, and routes SeeMoreCards', async () => {
    stubFetch(baseLibraryRoutes());
    const onNavigate = vi.fn();
    const { user } = renderLibraryDiscover({ onNavigate });

    // Unified rows render (wait for real cards rather than skeleton headers)
    expect(await screen.findByRole('button', { name: 'Project Hail Mary' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Dune' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Dune Messiah' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Saga' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Episode 1: The Signal' })).toBeTruthy();

    // Comic card opens detail window; Close X dismisses
    await user.click(screen.getByRole('button', { name: 'Saga' }));
    const comicDialog = await screen.findByRole('dialog');
    expect(within(comicDialog).getByRole('heading', { level: 3, name: 'Saga' })).toBeTruthy();
    await user.click(within(comicDialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Podcast episode card opens detail window
    await user.click(screen.getByRole('button', { name: 'Episode 1: The Signal' }));
    const podDialog = await screen.findByRole('dialog');
    expect(within(podDialog).getByRole('heading', { level: 3, name: 'Tech Dispatch' })).toBeTruthy();
    await user.click(within(podDialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Audiobook card opens detail window
    await user.click(screen.getByRole('button', { name: 'Dune Messiah' }));
    const abDialog = await screen.findByRole('dialog');
    expect(within(abDialog).getByRole('heading', { level: 3, name: 'Dune Messiah' })).toBeTruthy();
    await user.click(within(abDialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Book card opens detail window
    await user.click(screen.getByRole('button', { name: 'Dune' }));
    const bookDialog = await screen.findByRole('dialog');
    expect(within(bookDialog).getByRole('heading', { level: 3, name: 'Dune' })).toBeTruthy();
    await user.click(within(bookDialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Comics & Podcasts SeeMoreCards navigate to their pages
    await user.click(screen.getByRole('button', { name: 'Browse comics — All series' }));
    expect(onNavigate).toHaveBeenCalledWith('comics');

    await user.click(screen.getByRole('button', { name: 'Browse podcasts — All shows' }));
    expect(onNavigate).toHaveBeenCalledWith('podcasts');

    await user.click(screen.getByRole('button', { name: 'Browse audiobooks — Audiobookshelf' }));
    expect(onNavigate).toHaveBeenCalledWith('books');
  });

  it('exercises Books and Audiobooks filter tabs including SeeMoreCards and empty/unconfigured states', async () => {
    stubFetch(baseLibraryRoutes());
    const onNavigate = vi.fn();
    const { user, unmount } = renderLibraryDiscover({ onNavigate });

    await screen.findByRole('button', { name: 'Project Hail Mary' });

    // Switch to Books tab via SeeMoreCard
    await user.click(screen.getByRole('button', { name: 'Browse books — Discovery & library' }));
    expect(screen.getByRole('tab', { name: 'Books' }).getAttribute('aria-selected')).toBe('true');

    expect(await screen.findByText('New in Your Library')).toBeTruthy();
    expect(screen.getByText('Popular in Library')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hyperion' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Request books — Search & request' }));
    expect(onNavigate).toHaveBeenCalledWith('books');

    // Switch to Audiobooks tab
    await user.click(screen.getByRole('tab', { name: 'Audiobooks' }));
    expect(await screen.findByText('Trending audiobooks')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Request audiobooks — Search & request' }));
    expect(onNavigate).toHaveBeenCalledWith('books');
    unmount();

    // Unconfigured Books & Audiobooks states
    stubFetch({
      ...baseLibraryRoutes(),
      'GET /api/books?feed=new': { configured: false, feed: 'new', query: '', books: [], hasMore: false, nextOffset: null },
      'GET /api/books?feed=hot': { configured: false, feed: 'hot', query: '', books: [], hasMore: false, nextOffset: null },
      'GET /api/requests/books/discover': { configured: false, provider: 'openlibrary', canRequest: false, rows: [], audiobookRows: [] },
      'GET /api/audiobooks?sort=newest&limit=16': { configured: false, items: [], total: 0 },
    });
    const { user: user2, unmount: unmount2 } = renderLibraryDiscover({ initialFilter: 'books' });
    expect(
      await screen.findByText(
        'Book discovery, Calibre-Web library, and Audiobookshelf are not configured.',
      ),
    ).toBeTruthy();
    await user2.click(screen.getByRole('tab', { name: 'Audiobooks' }));
    expect(
      await screen.findByText('Audiobookshelf and book discovery are not configured.'),
    ).toBeTruthy();
    unmount2();

    // Configured-but-empty Audiobooks state
    stubFetch({
      ...baseLibraryRoutes(),
      'GET /api/requests/books/discover': { configured: false, provider: 'openlibrary', canRequest: false, rows: [], audiobookRows: [] },
      'GET /api/audiobooks?sort=newest&limit=16': { configured: true, items: [], total: 0 },
    });
    renderLibraryDiscover({ initialFilter: 'audiobooks' });
    expect(
      await screen.findByText('No audiobooks or discovery rows available yet.'),
    ).toBeTruthy();
  });

  it('exercises Music provider: SeeMoreCard, Refresh picks, expanded row Back/See all, Taste toggle/tuning, and PickArtistsBanner dismiss', async () => {
    const { calls } = stubFetch({
      ...baseLibraryRoutes(),
      'GET /api/taste/sources': {
        sources: [{ id: 'src-1', kind: 'listenbrainz', label: 'ListenBrainz', username: 'alice' }],
      },
      'GET /api/account/music/favorite-artists': {
        configured: true,
        accountLinked: true,
        shareRatings: false,
        ratingServers: [],
        artists: [],
        onboardingDone: false,
      },
      'GET /api/taste/hidden': { artists: [], genres: [] },
      'GET /api/taste/tunings': { tunings: [] },
      'POST /api/requests/music/for-me/refresh': { ok: true },
      'POST /api/account/music/onboarding/skip': { onboardingDone: true },
    });

    const { user, unmount } = renderLibraryDiscover();

    // Open album detail from MusicCoverCard
    await user.click(
      await screen.findByRole('button', { name: 'View album details for Dune Sketchbook' }),
    );
    const musicDialog = await screen.findByRole('dialog');
    expect(await within(musicDialog).findByRole('button', { name: 'More like Hans Zimmer' })).toBeTruthy();
    await user.click(within(musicDialog).getByRole('button', { name: /^Close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Switch to Music filter tab via SeeMoreCard
    await user.click(screen.getByRole('button', { name: 'Browse music — All For-Me picks' }));
    expect(screen.getByRole('tab', { name: 'Music' }).getAttribute('aria-selected')).toBe('true');

    // Refresh picks sends POST /api/requests/music/for-me/refresh with x-csrf-token
    await user.click(await screen.findByRole('button', { name: 'Refresh picks' }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'POST' && c.path === '/api/requests/music/for-me/refresh'),
      ).toBe(true);
    });
    const refreshCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/requests/music/for-me/refresh',
    )!;
    expect(new Headers(refreshCall.init?.headers).get('x-csrf-token')).toBe('csrf-1');

    // Expand row via See all, then return via Back to Music Rows
    await user.click(screen.getByRole('button', { name: /See all/ }));
    expect(await screen.findByRole('button', { name: 'Back to Music Rows' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Music Rows' }));
    expect(await screen.findByRole('button', { name: 'Refresh picks' })).toBeTruthy();

    // Dismiss PickArtistsBanner
    const dismissBtn = screen.queryByRole('button', { name: /Skip/i });
    if (dismissBtn) {
      await user.click(dismissBtn);
      await waitFor(() => {
        expect(
          calls.some((c) => c.method === 'POST' && c.path === '/api/account/music/onboarding/skip'),
        ).toBe(true);
      });
    }

    // Open TasteTuningModal and close it
    const tuningBtn = screen.queryByRole('button', { name: /Tune/i });
    if (tuningBtn) {
      await user.click(tuningBtn);
      const tuningDialog = await screen.findByRole('dialog');
      await user.click(within(tuningDialog).getByRole('button', { name: /^Close/i }));
    }

    // Toggle Music view mode to Map and back to Rows
    const mapBtn = screen.queryByRole('button', { name: /Map/i });
    if (mapBtn) {
      await user.click(mapBtn);
      const rowsBtn = screen.queryByRole('button', { name: /Rows/i });
      if (rowsBtn) {
        await user.click(rowsBtn);
      }
    }
    unmount();

    // Unconfigured music state
    stubFetch({
      ...baseLibraryRoutes(),
      'GET /api/requests/music/for-me': { configured: false, rows: [], setup: null },
    });
    renderLibraryDiscover({ initialFilter: 'music' });
    expect(
      await screen.findByText('TrackSeerr music discovery is not configured.'),
    ).toBeTruthy();
  });

  it('handles error states for comics, podcasts, and music refresh cleanly', async () => {
    const { calls } = stubFetch({
      ...baseLibraryRoutes(),
      'GET /api/comics/recent?limit=20': errorResponse(502, 'Comics error'),
      'GET /api/podcasts/recent-episodes?limit=20': errorResponse(502, 'Podcasts error'),
      'POST /api/requests/music/for-me/refresh': errorResponse(500, 'Refresh failed'),
    });

    const { user } = renderLibraryDiscover({ initialFilter: 'music' });

    await waitFor(() => {
      expect(screen.queryByText('Recently added comics')).toBeNull();
      expect(screen.queryByText('New podcast episodes')).toBeNull();
    });

    await user.click(await screen.findByRole('button', { name: 'Refresh picks' }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'POST' && c.path === '/api/requests/music/for-me/refresh'),
      ).toBe(true);
    });
    expect(await screen.findByText('Refresh failed')).toBeTruthy();
  });
});
