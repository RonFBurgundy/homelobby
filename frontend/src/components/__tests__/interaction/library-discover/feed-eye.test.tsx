// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { Newspaper as FakeIcon } from 'lucide-react';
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
import { FeedRowFrame } from '../../../ui';
import { createDefaultDiscoverRegistry, type DiscoverRowProvider } from '../../../../discover';
import { FeedFilterGroups, NothingMatches } from '../../../../discover/feedFilters';
import { clearMusicOnboardingCache } from '../../../../discover/providers/music';
import { FeaturesProvider } from '../../../../features';
import { libraryFormatsStore } from '../../../../hooks/useLibraryFormats';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { DiscoverWithTypeKeys, typeKey } from '../../../../test/discoverKeys';

// The eye and its empty state are clicked through the real feeds below.
void FeedFilterGroups;
void NothingMatches;

const FEATURES = new Set<string>([
  FEATURE_IDS.music,
  FEATURE_IDS.musicLibrary,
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
  genres: [],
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
  genres: [],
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

const OWNED = new Map<string, readonly string[]>([
  ['Owned Record', ['music']],
  ['Owned Novel', ['ebook']],
  ['Heard Novel', ['audiobook']],
]);

const album = (id: string, title: string, genres: string[]): MusicDiscoveryItem => ({
  ...MUSIC_ALBUM,
  id,
  title,
  album: title,
  albumDiscoveryId: id,
  genres,
});

const discoverBook = (id: string, title: string): BookDiscoverItem => ({
  ...DISCOVER_BOOK,
  id,
  title,
});

function routes(): FetchRoutes {
  return {
    ...baseLibraryRoutes(),
    'GET /api/requests/music/for-me': {
      configured: true,
      rows: [
        {
          key: 'music-for-you',
          title: 'Picked for you',
          kind: 'albums',
          items: [album('a1', 'Owned Record', ['Jazz']), album('a2', 'Fresh Record', ['Rock'])],
        },
        {
          key: 'music-rock',
          title: 'Loud picks',
          kind: 'albums',
          items: [album('a3', 'Loud Record', ['Rock'])],
        },
      ],
      setup: null,
    },
    'GET /api/requests/books/discover': {
      configured: true,
      provider: 'openlibrary',
      canRequest: true,
      rows: [
        {
          key: 'trending',
          title: 'Trending books',
          items: [discoverBook('b1', 'Owned Novel'), discoverBook('b2', 'Unread Novel')],
        },
      ],
      audiobookRows: [
        {
          key: 'ab_trending',
          title: 'Trending audiobooks',
          items: [discoverBook('b3', 'Heard Novel'), discoverBook('b4', 'Silent Novel')],
        },
      ],
    },
    'GET /api/comics/recent?limit=20': {
      configured: true,
      items: [COMIC_SAGA, { ...COMIC_SAGA, id: 'comic-2', title: 'Maus', genres: ['History'] }],
    },
    'POST /api/library/formats': (init: RequestInit | undefined) => {
      const body = JSON.parse(String(init?.body)) as Record<string, Array<{ title: string }>>;
      const titles = Object.values(body).find(Array.isArray) ?? [];
      return {
        results: {},
        itemResults: titles.map((entry) => OWNED.get(entry.title) ?? []),
        itemMatches: [],
        indexedAt: {},
      };
    },
  };
}

function mount(registry = createDefaultDiscoverRegistry(), overrides: FetchRoutes = {}) {
  const stub = stubFetch({ ...routes(), ...overrides });
  // Feeds outside the one under test may ask for things these routes do not stub.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const rendered = renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        <DiscoverWithTypeKeys
          active
          isAdmin={false}
          csrfToken="csrf-1"
          userId={1}
          availableFeatures={FEATURES}
          onNavigate={vi.fn()}
          registry={registry}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
  return { ...stub, ...rendered };
}

/** The row holding the search box: the Discover tool row. */
function toolRow(): HTMLElement {
  const row = screen.getByRole('searchbox').closest('form')?.parentElement;
  if (!row) throw new Error('no tool row');
  return row;
}

const eye = (): Promise<HTMLElement> =>
  within(toolRow()).findByRole('button', { name: /^Filters/ });
const card = (name: string | RegExp): HTMLElement | null => screen.queryAllByRole('button', { name })[0] ?? null;
const refreshCount = (): number =>
  within(toolRow()).getAllByRole('button', { name: /refresh/i }).length;

function pill(group: string, name: string): HTMLElement {
  const popover = screen.getByRole('dialog', { name: 'Filters' });
  return within(within(popover).getByRole('group', { name: group })).getByRole('button', { name });
}

const fakeProvider: DiscoverRowProvider = {
  id: 'fakeplay',
  order: 200,
  feedType: { id: 'games', label: 'Games' },
  useProvider() {
    return {
      load: { start: () => Promise.resolve(null), apply: () => undefined },
      configured: true,
      buildRows: () => [
        {
          key: 'fake_games',
          title: 'New games',
          render: (isFocused, registerRow) => (
            <FeedRowFrame
              key="fake_games"
              rowKey="fake_games"
              title="New games"
              isFocused={isFocused}
              registerRowRef={registerRow}
            >
              <button type="button">Chess</button>
            </FeedRowFrame>
          ),
        },
      ],
    };
  },
  filters: [{ id: 'games', label: 'Games', icon: FakeIcon, order: 90, render: () => null }],
};

afterEach(async () => {
  cleanup();
  clearMusicOnboardingCache();
  await libraryFormatsStore.flush();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the eye on the All feed', () => {
  it('narrows the rows to one type, counts it, and restores with All', async () => {
    const registry = createDefaultDiscoverRegistry();
    registry.register(fakeProvider);
    const { user, calls } = mount(registry);
    await screen.findAllByRole('button', { name: /Owned Record/ });
    await screen.findByRole('button', { name: 'Saga' });

    const key = await eye();
    expect(key.getAttribute('aria-label')).toBe('Filters');
    expect(refreshCount()).toBe(1);
    await user.click(key);
    await user.click(pill('Show', 'Music'));

    expect(card(/Owned Record/)).toBeTruthy();
    expect(card('Saga')).toBeNull();
    expect(card('Dune Messiah')).toBeNull();
    expect(card('Chess')).toBeNull();
    expect(key.getAttribute('aria-label')).toBe('Filters (1)');

    // A registered integration brings its own pill with no change to the view.
    await user.click(pill('Show', 'Games'));
    expect(card('Chess')).toBeTruthy();
    expect(card(/Owned Record/)).toBeNull();

    await user.click(pill('Show', 'All'));
    expect(card('Saga')).toBeTruthy();
    expect(card(/Owned Record/)).toBeTruthy();
    expect(key.getAttribute('aria-label')).toBe('Filters');
    // A view choice: the saved row layout is never written.
    expect(calls.some((c) => c.method !== 'GET' && c.path === '/api/account/discover-layout')).toBe(
      false,
    );
  });
});

describe('the eye on the Music feed', () => {
  it('filters picks by genre and by what the music library holds', async () => {
    const { user } = mount();
    await user.click(typeKey('Music'));
    await screen.findAllByRole('button', { name: /Loud Record/ });

    const key = await eye();
    expect(refreshCount()).toBe(1);
    await user.click(key);

    await user.click(pill('Genre', 'Jazz'));
    expect(card(/Owned Record/)).toBeTruthy();
    expect(card(/Fresh Record/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Loud picks' })).toBeNull();
    expect(key.getAttribute('aria-label')).toBe('Filters (1)');

    await user.click(pill('Genre', 'All genres'));
    await user.click(pill('Source', 'In my library'));
    await waitFor(() => expect(card(/Owned Record/)).toBeTruthy());
    expect(card(/Loud Record/)).toBeNull();

    await user.click(pill('Genre', 'Rock'));
    expect(screen.getByText('Nothing matches these filters')).toBeTruthy();
    expect(key.getAttribute('aria-label')).toBe('Filters (2)');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(card(/Owned Record/)).toBeTruthy();
    expect(card(/Loud Record/)).toBeTruthy();
    expect(key.getAttribute('aria-label')).toBe('Filters');
  });
});

describe('artists and tracks under the Music source filter', () => {
  it('keeps an owned artist and a track of an owned album', async () => {
    const pick = (extra: Partial<MusicDiscoveryItem>): MusicDiscoveryItem => ({
      ...MUSIC_ALBUM,
      albumDiscoveryId: null,
      album: null,
      ...extra,
    });
    const { user, calls } = mount(createDefaultDiscoverRegistry(), {
      'GET /api/requests/music/for-me': {
        configured: true,
        rows: [
          {
            key: 'mixed',
            title: 'Mixed picks',
            kind: 'artists',
            items: [
              pick({ id: 'r1', itemType: 'artist', title: 'Owned Band', artist: 'Owned Band' }),
              pick({ id: 'r2', itemType: 'artist', title: 'New Band', artist: 'New Band' }),
              pick({ id: 't1', itemType: 'track', title: 'Held Song', album: 'Cellar Tapes' }),
              pick({ id: 't2', itemType: 'track', title: 'Loose Song' }),
            ],
          },
        ],
        setup: null,
      },
      'POST /api/library/formats': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body)) as { items: Array<{ title: string; kind?: string }> };
        return {
          results: {},
          itemResults: body.items.map((entry) =>
            (entry.kind === 'artist' ? entry.title === 'Owned Band' : entry.title === 'Cellar Tapes')
              ? ['music']
              : [],
          ),
          itemMatches: [],
          indexedAt: {},
        };
      },
    });
    await user.click(typeKey('Music'));
    await screen.findAllByRole('button', { name: /New Band/ });

    await user.click(await eye());
    await user.click(pill('Source', 'In my library'));
    await waitFor(() => expect(card(/Owned Band/)).toBeTruthy());
    expect(card(/Held Song/)).toBeTruthy();
    expect(card(/New Band/)).toBeNull();
    expect(card(/Loose Song/)).toBeNull();

    const sent = calls
      .filter((c) => c.method === 'POST' && c.path === '/api/library/formats')
      .flatMap((c) => (JSON.parse(String(c.init?.body)) as { items: unknown[] }).items);
    expect(sent).toContainEqual({ title: 'Owned Band', kind: 'artist' });
    expect(sent).toContainEqual({ title: 'Cellar Tapes', authors: ['Hans Zimmer'] });

    await user.click(pill('Source', 'Not in my library'));
    expect(card(/New Band/)).toBeTruthy();
    expect(card(/Loose Song/)).toBeTruthy();
    expect(card(/Owned Band/)).toBeNull();
  });
});

describe('the eye on the Books and Audiobooks feeds', () => {
  it('splits Books by ebook ownership', async () => {
    const { user } = mount();
    await user.click(typeKey('Books'));
    await screen.findByRole('button', { name: 'Unread Novel' });

    const key = await eye();
    expect(refreshCount()).toBe(1);
    await user.click(key);
    await user.click(pill('Source', 'In my library'));
    await waitFor(() => expect(card('Owned Novel')).toBeTruthy());
    expect(card('Unread Novel')).toBeNull();
    // Library rows are all in the library.
    expect(card('Dune')).toBeTruthy();
    expect(key.getAttribute('aria-label')).toBe('Filters (1)');

    await user.click(pill('Source', 'Not in my library'));
    expect(card('Unread Novel')).toBeTruthy();
    expect(card('Owned Novel')).toBeNull();
    expect(card('Dune')).toBeNull();

    await user.click(pill('Source', 'Everything'));
    expect(card('Dune')).toBeTruthy();
    expect(key.getAttribute('aria-label')).toBe('Filters');
  });

  it('splits Audiobooks by audiobook ownership', async () => {
    const { user } = mount();
    await user.click(typeKey('Audiobooks'));
    await screen.findByRole('button', { name: 'Silent Novel' });

    await user.click(await eye());
    expect(refreshCount()).toBe(1);
    await user.click(pill('Source', 'In my library'));
    await waitFor(() => expect(card('Heard Novel')).toBeTruthy());
    expect(card('Silent Novel')).toBeNull();
    expect(card('Dune Messiah')).toBeTruthy();

    await user.click(pill('Source', 'Not in my library'));
    expect(card('Silent Novel')).toBeTruthy();
    expect(card('Heard Novel')).toBeNull();
    expect(card('Dune Messiah')).toBeNull();
  });
});

const genred = (id: string, title: string, genres: string[]): BookDiscoverItem => ({
  ...discoverBook(id, title),
  genres,
});

function genreRoutes(configured: boolean): FetchRoutes {
  const books = [
    genred('g1', 'Owned Novel', ['Fantasy']),
    genred('g2', 'Unread Novel', ['Fantasy']),
    genred('g3', 'Cold Case', ['Mystery']),
  ];
  const library = (feed: string, items: BookItem[]) => ({
    configured,
    feed,
    query: '',
    books: configured ? items : [],
    hasMore: false,
    nextOffset: null,
  });
  return {
    'GET /api/books?feed=new': library('new', [{ ...BOOK_DUNE, categories: ['fantasy'] }]),
    'GET /api/books?feed=hot': library('hot', [BOOK_POPULAR]),
    'GET /api/audiobooks?sort=newest&limit=16': { configured, items: [], total: 0 },
    'GET /api/requests/books/discover': {
      configured: true,
      provider: 'openlibrary',
      canRequest: true,
      rows: [{ key: 'trending', title: 'Trending books', items: books }],
      audiobookRows: [{ key: 'ab_trending', title: 'Trending audiobooks', items: books }],
    },
  };
}

describe('the genre pills on the Books and Audiobooks feeds', () => {
  it('filters Books discovery and library rows by genre, combined with Source', async () => {
    const { user } = mount(createDefaultDiscoverRegistry(), genreRoutes(true));
    await user.click(typeKey('Books'));
    await screen.findByRole('button', { name: 'Cold Case' });

    const key = await eye();
    await user.click(key);
    await user.click(pill('Genre', 'Fantasy'));
    expect(card('Unread Novel')).toBeTruthy();
    expect(card('Cold Case')).toBeNull();
    // Library rows match on their own categories.
    expect(card('Dune')).toBeTruthy();
    expect(card('Hyperion')).toBeNull();
    expect(key.getAttribute('aria-label')).toBe('Filters (1)');

    await user.click(pill('Source', 'Not in my library'));
    await waitFor(() => expect(card('Owned Novel')).toBeNull());
    expect(card('Unread Novel')).toBeTruthy();
    expect(key.getAttribute('aria-label')).toBe('Filters (2)');

    await user.click(pill('Genre', 'Mystery'));
    expect(card('Cold Case')).toBeTruthy();
    expect(card('Unread Novel')).toBeNull();

    await user.click(pill('Genre', 'All genres'));
    await user.click(pill('Source', 'Everything'));
    expect(card('Unread Novel')).toBeTruthy();
    expect(card('Hyperion')).toBeTruthy();
  });

  it.each(['Books', 'Audiobooks'])(
    'offers genres on %s with no library connected',
    async (type) => {
      const { user } = mount(createDefaultDiscoverRegistry(), genreRoutes(false));
      await user.click(typeKey(type));
      await screen.findByRole('button', { name: 'Cold Case' });

      await user.click(await eye());
      expect(
        within(screen.getByRole('dialog', { name: 'Filters' })).queryByRole('group', {
          name: 'Source',
        }),
      ).toBeNull();
      await user.click(pill('Genre', 'Mystery'));
      expect(card('Cold Case')).toBeTruthy();
      expect(card('Unread Novel')).toBeNull();
      await user.click(pill('Genre', 'All genres'));
      expect(card('Unread Novel')).toBeTruthy();
    },
  );
});

describe('the eye on the Comics and Podcasts feeds', () => {
  it('filters Comics by genre', async () => {
    const { user } = mount();
    await user.click(typeKey('Comics'));
    await screen.findByRole('button', { name: 'Maus' });

    const key = await eye();
    expect(refreshCount()).toBe(1);
    await user.click(key);
    await user.click(pill('Genre', 'History'));
    expect(card('Maus')).toBeTruthy();
    expect(card('Saga')).toBeNull();
    expect(key.getAttribute('aria-label')).toBe('Filters (1)');
    await user.click(pill('Genre', 'All genres'));
    expect(card('Saga')).toBeTruthy();
  });

  it('filters Podcasts by genre', async () => {
    const { user } = mount(createDefaultDiscoverRegistry(), {
      'GET /api/podcasts/recent-episodes?limit=20': {
        configured: true,
        items: [
          { ...PODCAST_EP, genres: ['Technology'] },
          { ...PODCAST_EP, id: 'ep-2', title: 'Old Empires', genres: ['History'] },
        ],
      },
    });
    await user.click(typeKey('Podcasts'));
    await screen.findByRole('button', { name: 'Old Empires' });

    const key = await eye();
    expect(refreshCount()).toBe(1);
    await user.click(key);
    await user.click(pill('Genre', 'History'));
    expect(card('Old Empires')).toBeTruthy();
    expect(card('Episode 1: The Signal')).toBeNull();
    expect(key.getAttribute('aria-label')).toBe('Filters (1)');
    await user.click(pill('Genre', 'All genres'));
    expect(card('Episode 1: The Signal')).toBeTruthy();
    expect(key.getAttribute('aria-label')).toBe('Filters');
  });

  it('keeps an empty eye on Podcasts when no episode has a genre', async () => {
    const { user } = mount();
    await user.click(typeKey('Podcasts'));
    await screen.findByRole('button', { name: 'Episode 1: The Signal' });

    await user.click(await eye());
    const popover = screen.getByRole('dialog', { name: 'Filters' });
    expect(await within(popover).findByText('Nothing to filter here yet.')).toBeTruthy();
    expect(within(popover).queryByRole('group')).toBeNull();
    expect(refreshCount()).toBe(1);
  });
});
