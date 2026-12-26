import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type ComicSeries,
  type LibraryGenre,
  type LibraryGenreItem,
  type MusicDiscoveryItem,
  type PodcastSummary,
  type RecentPodcastEpisode,
  type SavedItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../actions';
import { ToastProvider } from '../ui';
import { ComicsView, SavedComicsGrid } from '../views/ComicsView';
import { PodcastsView, SavedPodcastsGrid } from '../views/PodcastsView';
import { LibraryGenresPanel } from '../views/LibraryGenresPanel';
import { ComicSeriesCard, ComicSeriesDetailModal, comicSavedId } from '../views/comics/ComicParts';
import { PodcastCard, PodcastDetailModal, podcastSavedId } from '../views/podcasts/PodcastParts';
import { DiscoverSearchResults } from '../views/DiscoverSearchResults';
import { createDefaultSearchRegistry, executeSearch } from '../../search';
import {
  buildComicsRows,
  buildPodcastRows,
  MUSIC_FORMAT,
  RECENT_COMICS_ROW_KEY,
  RECENT_PODCAST_EPISODES_ROW_KEY,
} from '../../discover/providers';
import { DEFAULT_DISCOVER_PROVIDERS } from '../../discover/defaultProviders';
import {
  comicRef,
  createDefaultDetailRegistry,
  podcastEpisodeRef,
  podcastRef,
} from '../../detail';
import { fetchRecentComics, fetchRecentPodcastEpisodes } from '../../services';
import type { LibraryFormatsLookup } from '../../hooks';
import { ALL_FEATURES } from './all-features';
import { buildSearchState } from './search-test-utils';

const sampleComic: ComicSeries = {
  sourceId: 'komga',
  id: 'series-1',
  libraryId: 'lib-1',
  title: 'Saga',
  summary: 'Space opera.',
  publisher: 'Image',
  status: 'ONGOING',
  genres: ['Sci-Fi'],
  authors: ['Brian K. Vaughan'],
  bookCount: 12,
  coverUrl: '/api/comics/komga/series-1/cover',
};

const samplePodcast: PodcastSummary = {
  sourceId: 'audiobookshelf',
  id: 'pod-1',
  title: 'Hardcore History',
  author: 'Dan Carlin',
  description: 'Deep dives into history.',
  episodeCount: 68,
  genres: ['History'],
  coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
};

const sampleEpisode: RecentPodcastEpisode = {
  id: 'ep-99',
  sourceId: 'audiobookshelf',
  podcastId: 'pod-1',
  podcastTitle: 'Hardcore History',
  title: 'Twilight of the Aesir',
  description: 'Viking age.',
  publishedAt: '2026-02-15T12:00:00.000Z',
  durationSeconds: 14400,
  sizeBytes: 120 * 1024 * 1024,
  season: null,
  episode: '68',
  coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
  downloadUrl: '/api/podcasts/audiobookshelf/pod-1/episodes/ep-99/download',
};

const sampleMusicAlbum: MusicDiscoveryItem = {
  id: 'alb-1',
  itemType: 'album',
  title: 'Discovery',
  artist: 'Daft Punk',
  album: 'Discovery',
  coverUrl: '/cover.jpg',
  releaseDate: '2001-03-12',
  status: null,
  requestStatus: null,
  albumDiscoveryId: 'alb-1',
  artistDiscoveryId: 'art-1',
};

describe('recent comics and podcast episodes API clients', () => {
  const ok = (body: unknown): typeof fetch =>
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );

  it('fetches and parses recent comics with limit', async () => {
    const fetchImpl = ok({ configured: true, items: [sampleComic] });
    const res = await fetchRecentComics(20, fetchImpl);
    expect(res.configured).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[0]).toBe('/api/comics/recent?limit=20');
  });

  it('fetches and parses recent podcast episodes with limit', async () => {
    const fetchImpl = ok({ configured: true, items: [sampleEpisode] });
    const res = await fetchRecentPodcastEpisodes(20, fetchImpl);
    expect(res.configured).toBe(true);
    expect(res.items[0]?.podcastId).toBe('pod-1');
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[0]).toBe('/api/podcasts/recent-episodes?limit=20');
  });

  it('rejects malformed payloads', async () => {
    await expect(fetchRecentComics(20, ok({ configured: true }))).rejects.toThrow();
    await expect(fetchRecentPodcastEpisodes(20, ok({ configured: true }))).rejects.toThrow();
  });
});

describe('Comics Genres and Saved tabs + save toggles', () => {
  it('renders All, Genres, and Saved tabs in ComicsView', () => {
    const allHtml = renderToStaticMarkup(<ComicsView />);
    expect(allHtml).toContain('>All<');
    expect(allHtml).toContain('>Genres<');
    expect(allHtml).toContain('Saved (0)');

    const genresHtml = renderToStaticMarkup(<ComicsView initialTab="genres" />);
    expect(genresHtml).toContain('No comic genres indexed yet.');

    const savedHtml = renderToStaticMarkup(<ComicsView initialTab="saved" />);
    expect(savedHtml).toContain('Nothing saved yet.');
  });

  it('renders comic genres and selected comic genre items in LibraryGenresPanel', () => {
    const genres: LibraryGenre[] = [
      { name: 'Sci-Fi', itemCount: 4, format: 'comic' },
      { name: 'History', itemCount: 2, format: 'podcast' },
    ];
    const listHtml = renderToStaticMarkup(
      <LibraryGenresPanel
        format="comic"
        genres={genres}
        loading={false}
        error={null}
        selectedGenre={null}
        items={[]}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(listHtml).toContain('Sci-Fi');
    expect(listHtml).not.toContain('History');

    const items: LibraryGenreItem[] = [
      {
        externalId: 'komga:series-1',
        title: 'Saga',
        authors: ['Brian K. Vaughan'],
        coverUrl: '/api/comics/komga/series-1/cover',
        format: 'comic',
      },
    ];
    const itemsHtml = renderToStaticMarkup(
      <LibraryGenresPanel
        format="comic"
        genres={genres}
        loading={false}
        error={null}
        selectedGenre="Sci-Fi"
        items={items}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(itemsHtml).toContain('Saga');
    expect(itemsHtml).toContain('Back to Genres');
  });

  it('renders SavedComicsGrid and save toggles on card and detail modal', () => {
    const savedItem: SavedItem = {
      kind: 'comic',
      itemId: comicSavedId(sampleComic),
      title: sampleComic.title,
      authors: sampleComic.authors,
      coverUrl: sampleComic.coverUrl,
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const gridHtml = renderToStaticMarkup(
      <ToastProvider>
        <TitleActionsProvider
          csrfToken="csrf"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          initialSavedItems={[savedItem]}
          skipFetch
        >
          <SavedComicsGrid items={[savedItem]} onOpen={vi.fn()} />
        </TitleActionsProvider>
      </ToastProvider>,
    );
    expect(gridHtml).toContain('Saga');
    expect(gridHtml).not.toContain('data-art-zone="tools"');
    expect(gridHtml).not.toContain('data-art-zone="menu"');

    const cardHtml = renderToStaticMarkup(
      <ToastProvider>
        <TitleActionsProvider
          csrfToken="csrf"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          initialSavedItems={[savedItem]}
          skipFetch
        >
          <ComicSeriesCard series={sampleComic} onOpen={vi.fn()} />
        </TitleActionsProvider>
      </ToastProvider>,
    );
    expect(cardHtml).not.toContain('data-art-zone="tools"');
    expect(cardHtml).not.toContain('data-art-zone="menu"');

    const modalHtml = renderToStaticMarkup(
      <ToastProvider>
        <TitleActionsProvider
          csrfToken="csrf"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          skipFetch
        >
          <ComicSeriesDetailModal
            series={sampleComic}
            books={[]}
            totalBooks={12}
            loading={false}
            error={null}
            hasMore={false}
            onLoadMore={vi.fn()}
            onClose={vi.fn()}
          />
        </TitleActionsProvider>
      </ToastProvider>,
    );
    expect(modalHtml).toContain('Save comic');
  });
});

describe('Podcasts Genres and Saved tabs + save toggles', () => {
  it('renders All, Genres, and Saved tabs in PodcastsView', () => {
    const allHtml = renderToStaticMarkup(<PodcastsView />);
    expect(allHtml).toContain('>All<');
    expect(allHtml).toContain('>Genres<');
    expect(allHtml).toContain('Saved (0)');

    const genresHtml = renderToStaticMarkup(<PodcastsView initialTab="genres" />);
    expect(genresHtml).toContain('No podcast genres indexed yet.');

    const savedHtml = renderToStaticMarkup(<PodcastsView initialTab="saved" />);
    expect(savedHtml).toContain('Nothing saved yet.');
  });

  it('renders podcast genres and items in LibraryGenresPanel', () => {
    const genres: LibraryGenre[] = [
      { name: 'History', itemCount: 3, format: 'podcast' },
      { name: 'Sci-Fi', itemCount: 4, format: 'comic' },
    ];
    const listHtml = renderToStaticMarkup(
      <LibraryGenresPanel
        format="podcast"
        genres={genres}
        loading={false}
        error={null}
        selectedGenre={null}
        items={[]}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(listHtml).toContain('History');
    expect(listHtml).not.toContain('Sci-Fi');
  });

  it('renders SavedPodcastsGrid and save toggles on card and detail modal', () => {
    const savedItem: SavedItem = {
      kind: 'podcast',
      itemId: podcastSavedId(samplePodcast),
      title: samplePodcast.title,
      authors: ['Dan Carlin'],
      coverUrl: samplePodcast.coverUrl,
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const gridHtml = renderToStaticMarkup(
      <ToastProvider>
        <TitleActionsProvider
          csrfToken="csrf"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          initialSavedItems={[savedItem]}
          skipFetch
        >
          <SavedPodcastsGrid items={[savedItem]} onOpen={vi.fn()} />
        </TitleActionsProvider>
      </ToastProvider>,
    );
    expect(gridHtml).toContain('Hardcore History');
    expect(gridHtml).not.toContain('data-art-zone="tools"');
    expect(gridHtml).not.toContain('data-art-zone="menu"');

    const cardHtml = renderToStaticMarkup(
      <ToastProvider>
        <TitleActionsProvider
          csrfToken="csrf"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          initialSavedItems={[savedItem]}
          skipFetch
        >
          <PodcastCard podcast={samplePodcast} onOpen={vi.fn()} />
        </TitleActionsProvider>
      </ToastProvider>,
    );
    expect(cardHtml).not.toContain('data-art-zone="tools"');
    expect(cardHtml).not.toContain('data-art-zone="menu"');

    const modalHtml = renderToStaticMarkup(
      <ToastProvider>
        <TitleActionsProvider
          csrfToken="csrf"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          skipFetch
        >
          <PodcastDetailModal
            podcast={samplePodcast}
            episodes={[]}
            totalEpisodes={68}
            loading={false}
            error={null}
            hasMore={false}
            onLoadMore={vi.fn()}
            onClose={vi.fn()}
          />
        </TitleActionsProvider>
      </ToastProvider>,
    );
    expect(modalHtml).toContain('Save podcast');
  });
});

describe('Search providers for comics, podcasts, and music In-Library badge', () => {
  it('registers library-comics and library-podcasts with feature gates and renders items', async () => {
    const registry = createDefaultSearchRegistry({
      fetchMediaDiscoverFn: vi.fn().mockResolvedValue({ configured: false }),
      searchMusicUnifiedFn: vi.fn().mockResolvedValue({ configured: false }),
      fetchMusicLibraryAlbumsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
      fetchMusicLibraryArtistsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
      fetchBooksFn: vi.fn().mockResolvedValue({ configured: false }),
      fetchAudiobooksFn: vi.fn().mockResolvedValue({ configured: false }),
      searchRequestableBooksFn: vi.fn().mockResolvedValue({ results: [] }),
      fetchComicsFn: vi.fn().mockResolvedValue({
        configured: true,
        items: [sampleComic],
        hasMore: false,
        libraries: [],
      }),
      fetchPodcastsFn: vi.fn().mockResolvedValue({
        configured: true,
        items: [samplePodcast],
        hasMore: false,
      }),
    });

    expect(registry.list(new Set([FEATURE_IDS.comics])).map((p) => p.id)).toEqual([
      'library-comics',
    ]);
    expect(registry.list(new Set([FEATURE_IDS.podcasts])).map((p) => p.id)).toEqual([
      'library-podcasts',
    ]);

    const outcome = await executeSearch('saga', new AbortController().signal, registry, ALL_FEATURES);
    const comicGroup = outcome.groups.find((g) => g.id === 'library-comics');
    const podcastGroup = outcome.groups.find((g) => g.id === 'library-podcasts');
    expect(comicGroup?.title).toBe('In your comics library');
    expect(podcastGroup?.title).toBe('In your podcasts');

    const state = await buildSearchState(registry, 'saga');
    const html = renderToStaticMarkup(
      <DiscoverSearchResults
        query="saga"
        search={state}
        domainFilter="all"
        onChangeDomainFilter={vi.fn()}
        onClearSearch={vi.fn()}
        scrollContainerRef={createRef<HTMLDivElement>()}
        onOpenSeerrDetail={vi.fn()}
        onOpenMusicDetail={vi.fn()}
        onRequestMusicItem={vi.fn().mockResolvedValue(undefined)}
        musicRequestingId={null}
        onOpenLibraryBook={vi.fn()}
        onOpenAudiobook={vi.fn()}
        onOpenComic={vi.fn()}
        onOpenPodcast={vi.fn()}
        onRequestBook={vi.fn().mockResolvedValue(undefined)}
        requestingBookId={null}
        requestedBookIds={new Set<string>()}
        bookRequestError={null}
        canRequest
      />,
    );
    expect(html).toContain('In your comics library');
    expect(html).toContain('Saga');
    expect(html).toContain('In your podcasts');
    expect(html).toContain('Hardcore History');
  });

  it('shows the In Library chip on music search cards when libraryFormats matches', async () => {
    const registry = createDefaultSearchRegistry({
      fetchMediaDiscoverFn: vi.fn().mockResolvedValue({ configured: false }),
      searchMusicUnifiedFn: vi.fn().mockResolvedValue({
        configured: true,
        query: 'discovery',
        artists: [],
        albums: [sampleMusicAlbum],
        tracks: [],
      }),
      fetchMusicLibraryAlbumsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
      fetchMusicLibraryArtistsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
      fetchBooksFn: vi.fn().mockResolvedValue({ configured: false }),
      fetchAudiobooksFn: vi.fn().mockResolvedValue({ configured: false }),
      searchRequestableBooksFn: vi.fn().mockResolvedValue({ results: [] }),
      fetchComicsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false, libraries: [] }),
      fetchPodcastsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
    });

    const state = await buildSearchState(registry, 'discovery');
    const baseProps = {
      query: 'discovery',
      search: state,
      domainFilter: 'all',
      onChangeDomainFilter: vi.fn(),
      onClearSearch: vi.fn(),
      scrollContainerRef: createRef<HTMLDivElement>(),
      onOpenSeerrDetail: vi.fn(),
      onOpenMusicDetail: vi.fn(),
      onRequestMusicItem: vi.fn().mockResolvedValue(undefined),
      musicRequestingId: null,
      onOpenLibraryBook: vi.fn(),
      onOpenAudiobook: vi.fn(),
      onRequestBook: vi.fn().mockResolvedValue(undefined),
      requestingBookId: null,
      requestedBookIds: new Set<string>(),
      bookRequestError: null,
      canRequest: true,
    };

    const ownedLookup: LibraryFormatsLookup = {
      has: (title, format, authors) =>
        title === 'Discovery' && format === MUSIC_FORMAT && authors?.[0] === 'Daft Punk',
      isPending: () => false,
      ensure: () => undefined,
    };
    const emptyLookup: LibraryFormatsLookup = {
      has: () => false,
      isPending: () => false,
      ensure: () => undefined,
    };

    const ownedHtml = renderToStaticMarkup(
      <DiscoverSearchResults {...baseProps} libraryFormats={ownedLookup} />,
    );
    expect(ownedHtml).toContain('In library');

    const unownedHtml = renderToStaticMarkup(
      <DiscoverSearchResults {...baseProps} libraryFormats={emptyLookup} />,
    );
    expect(unownedHtml).not.toContain('In library');
  });
});

describe('Discover rows for comics and podcasts + detail providers', () => {
  it('registers comics and podcasts Discover providers gated on their features', () => {
    const comicsProvider = DEFAULT_DISCOVER_PROVIDERS.find((p) => p.id === 'comics');
    const podcastsProvider = DEFAULT_DISCOVER_PROVIDERS.find((p) => p.id === 'podcasts');
    expect(comicsProvider?.requiresAnyFeature).toEqual([FEATURE_IDS.comics]);
    expect(podcastsProvider?.requiresAnyFeature).toEqual([FEATURE_IDS.podcasts]);
  });

  it('builds Recently added comics row with stable key and hides when empty or unconfigured', () => {
    const actions = { openComic: vi.fn(), onNavigate: vi.fn() };
    expect(buildComicsRows(false, [sampleComic], actions)).toEqual([]);
    expect(buildComicsRows(true, [], actions)).toEqual([]);

    const rows = buildComicsRows(true, [sampleComic], actions);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).toBe(RECENT_COMICS_ROW_KEY);
    expect(rows[0]?.title).toBe('Recently added comics');
    const html = renderToStaticMarkup(rows[0]?.render(false, vi.fn()) ?? <div />);
    expect(html).toContain('Recently added comics');
    expect(html).toContain('Saga');
    expect(html).toContain('Browse comics');
  });

  it('builds New podcast episodes row with stable key and hides when empty or unconfigured', () => {
    const actions = { openPodcastEpisode: vi.fn(), onNavigate: vi.fn() };
    expect(buildPodcastRows(false, [sampleEpisode], actions)).toEqual([]);
    expect(buildPodcastRows(true, [], actions)).toEqual([]);

    const rows = buildPodcastRows(true, [sampleEpisode], actions);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).toBe(RECENT_PODCAST_EPISODES_ROW_KEY);
    expect(rows[0]?.title).toBe('New podcast episodes');
    const html = renderToStaticMarkup(rows[0]?.render(false, vi.fn()) ?? <div />);
    expect(html).toContain('New podcast episodes');
    expect(html).toContain('Twilight of the Aesir');
    expect(html).toContain('Hardcore History');
    expect(html).toContain('Browse podcasts');
  });

  it('resolves comic and podcast detail refs in the default detail registry', () => {
    const registry = createDefaultDetailRegistry();
    expect(registry.resolve(comicRef(sampleComic))?.id).toBe('comics');
    expect(registry.resolve(podcastRef(samplePodcast))?.id).toBe('podcasts');
    expect(registry.resolve(podcastEpisodeRef(sampleEpisode))?.id).toBe('podcasts');
  });
});
