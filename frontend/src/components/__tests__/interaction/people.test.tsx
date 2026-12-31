// @vitest-environment happy-dom
import { useRef } from 'react';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookItem,
  MediaBackendInfo,
  MediaRequestOptions,
  MusicDetailResponse,
  PeopleSearchResponse,
  PersonPage,
  SeerrMediaDetail,
  SeerrMediaItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import {
  DetailHost,
  PersonDetailModal,
  audiobookRef,
  bookRef,
  createDefaultDetailRegistry,
  createPeopleProvider,
  discoverBookRef,
  musicRef,
  personRef,
  seerrRef,
  useDetailHost,
  type DetailRef,
} from '../../../detail';
import { createDetailOpeners } from '../../../discover/detailOpeners';
import { FeaturesProvider } from '../../../features';
import type { LibraryFormatsLookup } from '../../../hooks/useLibraryFormats';
import { useUnifiedSearch } from '../../../hooks/useUnifiedSearch';
import { resetLayersForTests } from '../../../navigation/layers';
import { createDefaultSearchRegistry, type SearchProviderDeps } from '../../../search';
import { errorResponse, renderWithProviders, stubFetch } from '../../../test/dom';
import { DiscoverSearchResults } from '../../views/DiscoverSearchResults';

const ALL_PEOPLE_FEATURES = new Set([
  'movies_tv',
  'music',
  'music_library',
  'books',
  'audiobooks',
  'issues',
]);

const SEERR_BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
  viewer: { request4kMovie: true, request4kTv: true },
};

const BASIC_REQUEST_OPTIONS: MediaRequestOptions = {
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

const EMPTY_FORMATS: LibraryFormatsLookup = {
  has: () => false,
  isPending: () => false,
  ensure: () => undefined,
};

const BRAD_PITT_SEARCH: PeopleSearchResponse = {
  people: [
    {
      sourceId: 'seerr',
      id: '287',
      name: 'Brad Pitt',
      imageUrl: 'https://image.tmdb.org/t/p/w185/brad.jpg',
      roles: ['actor'],
      knownFor: 'Fight Club, Se7en',
      openRef: null,
    },
  ],
  sources: [{ id: 'seerr', ok: true }],
};

const BRAD_PITT_PAGE: PersonPage = {
  sourceId: 'seerr',
  id: '287',
  name: 'Brad Pitt',
  imageUrl: 'https://image.tmdb.org/t/p/w185/brad.jpg',
  bio: 'William Bradley Pitt is an American actor and film producer known for Fight Club and Se7en.',
  facts: [
    { label: 'Born', value: '1963-12-18, Shawnee, Oklahoma, USA' },
    { label: 'Known for', value: 'Acting' },
  ],
  roles: ['actor', 'director'],
  rows: [
    {
      key: 'in-library',
      title: 'In your library',
      credits: [
        {
          ref: { provider: 'seerr', kind: 'movie', id: '550' },
          title: 'Fight Club',
          subtitle: 'Tyler Durden',
          imageUrl: null,
          year: 1999,
          mediaType: 'movie',
          availability: 'available',
          role: 'actor',
        },
      ],
    },
    {
      key: 'request',
      title: 'Request',
      credits: [
        {
          ref: { provider: 'seerr', kind: 'movie', id: '807' },
          title: 'Se7en',
          subtitle: 'David Mills',
          imageUrl: null,
          year: 1995,
          mediaType: 'movie',
          availability: 'requested',
          role: 'actor',
        },
      ],
    },
    {
      key: 'directed',
      title: 'Directed',
      credits: [
        {
          ref: { provider: 'seerr', kind: 'tv', id: '900' },
          title: 'Short Anthology',
          subtitle: 'Director',
          imageUrl: null,
          year: 2020,
          mediaType: 'tv',
          availability: 'partial',
          role: 'director',
        },
      ],
    },
  ],
  links: [{ label: 'TMDB', url: 'https://www.themoviedb.org/person/287' }],
};

const FIGHT_CLUB_DETAIL: SeerrMediaDetail = {
  id: 550,
  mediaType: 'movie',
  mediaDbId: null,
  title: 'Fight Club',
  tagline: 'Mischief. Mayhem. Soap.',
  overview: 'An insomniac office worker forms an underground club.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '1999-10-15',
  runtime: 139,
  voteAverage: 8.4,
  genres: ['Drama'],
  status: 'available',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
  cast: [
    {
      id: 287,
      name: 'Brad Pitt',
      character: 'Tyler Durden',
      profileUrl: null,
    },
  ],
};

const FIGHT_CLUB_SEARCH_ITEM: SeerrMediaItem = {
  id: 550,
  mediaType: 'movie',
  title: 'Fight Club',
  overview: 'An insomniac office worker forms an underground club.',
  releaseDate: '1999-10-15',
  posterUrl: null,
  voteAverage: 8.4,
  status: 'available',
};

const PROJECT_HAIL_MARY: BookItem = {
  id: 42,
  title: 'Project Hail Mary',
  authors: ['Andy Weir; Blake Crouch'],
  published: '2021-05-04',
  summary: 'A lone astronaut wakes up on a spaceship.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  seriesName: 'Hail Mary',
};

const ANDY_WEIR_PAGE: PersonPage = {
  sourceId: 'book-authors',
  id: encodeURIComponent('Andy Weir'),
  name: 'Andy Weir',
  imageUrl: null,
  bio: 'Author of The Martian and Project Hail Mary.',
  facts: [{ label: 'Born', value: '1972-06-16' }],
  roles: ['author'],
  rows: [
    {
      key: 'in-library',
      title: 'In your library',
      credits: [
        {
          ref: { provider: 'calibre-web', kind: 'book', id: '42' },
          title: 'Project Hail Mary',
          subtitle: null,
          imageUrl: null,
          year: 2021,
          mediaType: 'book',
          availability: 'available',
          role: 'author',
          seed: PROJECT_HAIL_MARY,
        },
      ],
    },
  ],
  links: [],
};

const AUDIOBOOK_ITEM: AudiobookItem = {
  id: 'abs-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary (Audio)',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter; Scott Brick'],
  seriesName: null,
  publishedYear: '2021',
  description: 'A lone astronaut wakes up.',
  genres: ['Sci-Fi'],
  durationSeconds: 57600,
  numChapters: 30,
  addedAt: '2026-01-01T00:00:00.000Z',
  coverUrl: '',
  downloadUrl: '/api/audiobooks/abs-1/download',
};

const RAY_PORTER_PAGE: PersonPage = {
  sourceId: 'audiobook-narrators',
  id: encodeURIComponent('Ray Porter'),
  name: 'Ray Porter',
  imageUrl: null,
  bio: 'Narrator of audiobooks.',
  facts: [],
  roles: ['narrator'],
  rows: [
    {
      key: 'in-library',
      title: 'In your library',
      credits: [
        {
          ref: { provider: 'audiobookshelf', kind: 'audiobook', id: 'abs-1' },
          title: 'Project Hail Mary (Audio)',
          subtitle: null,
          imageUrl: null,
          year: 2021,
          mediaType: 'audiobook',
          availability: 'available',
          role: 'narrator',
          seed: AUDIOBOOK_ITEM,
        },
      ],
    },
  ],
  links: [],
};

const DAFT_PUNK_SEARCH: PeopleSearchResponse = {
  people: [
    {
      sourceId: 'trackseerr',
      id: 'art-1',
      name: 'Daft Punk',
      imageUrl: null,
      roles: ['artist'],
      knownFor: 'Discovery',
      openRef: { provider: 'trackseerr', kind: 'artist', id: 'art-1' },
    },
  ],
  sources: [{ id: 'trackseerr', ok: true }],
};

const DAFT_PUNK_ALBUM: MusicDetailResponse & { readonly artistDiscoveryId: string } = {
  kind: 'album',
  id: 'alb-1',
  title: 'Discovery',
  artist: 'Daft Punk',
  artistDiscoveryId: 'art-1',
  coverUrl: null,
  releaseDate: '2001-03-12',
  status: null,
  tracks: [],
  albums: [],
};

const DAFT_PUNK_ARTIST: MusicDetailResponse = {
  kind: 'artist',
  id: 'art-1',
  title: 'Daft Punk',
  artist: null,
  coverUrl: null,
  releaseDate: null,
  status: null,
  tracks: [],
  albums: [
    {
      id: 'alb-1',
      itemType: 'album',
      title: 'Discovery',
      artist: 'Daft Punk',
      album: 'Discovery',
      coverUrl: null,
      releaseDate: '2001-03-12',
      status: null,
      requestStatus: null,
      albumDiscoveryId: 'alb-1',
      artistDiscoveryId: 'art-1',
    },
  ],
};

function makeEmptyOtherSearchDeps(
  overrides: Partial<SearchProviderDeps> = {},
): SearchProviderDeps {
  return {
    fetchMediaDiscoverFn: async () => ({
      configured: true,
      feed: 'trending',
      query: '',
      page: 1,
      totalPages: 1,
      results: [],
    }),
    searchMusicUnifiedFn: async () => ({
      configured: false,
      query: '',
      artists: [],
      albums: [],
      tracks: [],
    }),
    fetchMusicLibraryAlbumsFn: async () => ({ configured: false, items: [], hasMore: false }),
    fetchMusicLibraryArtistsFn: async () => ({ configured: false, items: [], hasMore: false }),
    fetchBooksFn: async () => ({
      configured: false,
      feed: 'all',
      query: '',
      books: [],
      hasMore: false,
      nextOffset: null,
    }),
    fetchAudiobooksFn: async () => ({ configured: false, items: [], total: 0 }),
    searchRequestableBooksFn: async () => ({ query: '', source: 'openlibrary', results: [] }),
    fetchComicsFn: async () => ({ configured: false, items: [], hasMore: false, libraries: [] }),
    fetchPodcastsFn: async () => ({ configured: false, items: [], hasMore: false }),
    ...overrides,
  };
}

function SearchAndDetailHarness({
  query,
  deps,
  navigate = vi.fn(),
}: {
  readonly query: string;
  readonly deps?: Partial<SearchProviderDeps>;
  readonly navigate?: (route: string) => void;
}): JSX.Element {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const searchRegistry = useRef(createDefaultSearchRegistry(makeEmptyOtherSearchDeps(deps))).current;
  const search = useUnifiedSearch({
    query,
    enabled: true,
    available: ALL_PEOPLE_FEATURES,
    debounceMs: 0,
    registry: searchRegistry,
  });
  const detailHost = useDetailHost();
  const openers = createDetailOpeners(detailHost.openDetail);
  const detailRegistry = useRef(createDefaultDetailRegistry()).current;

  return (
    <FeaturesProvider available={ALL_PEOPLE_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={navigate}
        openDetail={detailHost.openDetail}
        mediaBackend={SEERR_BACKEND}
        initialQuotas={[]}
        skipFetch
      >
        <div ref={scrollContainerRef}>
          <DiscoverSearchResults
            query={query}
            search={search}
            domainFilter="all"
            onChangeDomainFilter={vi.fn()}
            onClearSearch={vi.fn()}
            scrollContainerRef={scrollContainerRef}
            onOpenSeerrDetail={openers.openSeerrDetail}
            onOpenMusicDetail={openers.openMusicDetail}
            onRequestMusicItem={vi.fn().mockResolvedValue(undefined)}
            musicRequestingId={null}
            onOpenLibraryBook={openers.openBook}
            onOpenAudiobook={openers.openAudiobook}
            onOpenDiscoverBook={(book, kind) => detailHost.openDetail(discoverBookRef(book, kind))}
            onOpenPerson={detailHost.openDetail}
            onRequestBook={vi.fn().mockResolvedValue(undefined)}
            requestingBookId={null}
            requestedBookIds={new Set()}
            bookRequestError={null}
            canRequest={true}
            libraryFormats={EMPTY_FORMATS}
          />
        </div>
        <DetailHost
          registry={detailRegistry}
          state={detailHost}
          csrfToken="csrf-1"
          isAdmin={false}
          onNavigate={navigate}
        />
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

function DetailLauncherHarness({
  initialRef,
  navigate = vi.fn(),
}: {
  readonly initialRef: DetailRef;
  readonly navigate?: (route: string) => void;
}): JSX.Element {
  const detailHost = useDetailHost();
  const detailRegistry = useRef(createDefaultDetailRegistry()).current;

  return (
    <FeaturesProvider available={ALL_PEOPLE_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={navigate}
        openDetail={detailHost.openDetail}
        mediaBackend={SEERR_BACKEND}
        initialQuotas={[]}
        skipFetch
      >
        <button type="button" onClick={() => detailHost.openDetail(initialRef)}>
          Launch initial window
        </button>
        <DetailHost
          registry={detailRegistry}
          state={detailHost}
          csrfToken="csrf-1"
          isAdmin={false}
          onNavigate={navigate}
        />
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

async function browserBack(): Promise<void> {
  await act(async () => {
    const popped = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
    });
    window.history.back();
    await popped;
  });
}

/** Makes every paragraph report more text than fits. */
function mockOverflow(): void {
  Object.defineProperty(HTMLParagraphElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 500,
  });
}

beforeEach(() => {
  resetLayersForTests();
  window.history.replaceState({ hl: 'home' }, '', '#/discover');
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLParagraphElement.prototype, 'scrollHeight');
  resetLayersForTests();
  vi.unstubAllGlobals();
});

describe('people search, person window, and stacked entry points', () => {
  it('searching "brad pitt" shows a People row; clicking him opens his person window with rows in order', async () => {
    mockOverflow();
    const { calls } = stubFetch({
      'GET /api/people/search?q=brad+pitt': BRAD_PITT_SEARCH,
      'GET /api/people/seerr/287': BRAD_PITT_PAGE,
    });

    const { user } = renderWithProviders(
      <SearchAndDetailHarness
        query="brad pitt"
        deps={{
          fetchMediaDiscoverFn: async () => ({
            configured: true,
            feed: 'trending',
            query: 'brad pitt',
            page: 1,
            totalPages: 1,
            results: [FIGHT_CLUB_SEARCH_ITEM],
          }),
        }}
      />,
    );

    const bradBtn = await screen.findByRole('button', { name: 'Open Brad Pitt' });
    expect(bradBtn.textContent).toContain('Brad Pitt');
    expect(bradBtn.textContent).toContain('Actor');
    expect(bradBtn.textContent).toContain('Fight Club, Se7en');

    // People row appears first, before Movies & TV.
    const peopleHeading = screen.getByRole('heading', { name: 'People' });
    const moviesHeading = screen.getByRole('heading', { name: 'Movies & TV' });
    expect(
      Boolean(peopleHeading.compareDocumentPosition(moviesHeading) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    await user.click(bradBtn);

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'GET' && c.path === '/api/people/seerr/287')).toBe(
        true,
      );
    });

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByRole('heading', { level: 3, name: 'Brad Pitt' })).toBeTruthy();
    });

    // Facts, roles, bio More toggle, and external link with rel="noreferrer".
    expect(within(dialog).getByText('1963-12-18, Shawnee, Oklahoma, USA')).toBeTruthy();
    const rolesRegion = within(dialog).getByLabelText('Roles');
    expect(within(rolesRegion).getByText('Actor')).toBeTruthy();
    expect(within(rolesRegion).getByText('Director')).toBeTruthy();

    const tmdbLink = within(dialog).getByRole('link', { name: 'TMDB' });
    expect(tmdbLink.getAttribute('href')).toBe('https://www.themoviedb.org/person/287');
    expect(tmdbLink.getAttribute('rel')).toBe('noreferrer');

    const showMoreBtn = within(dialog).getByRole('button', { name: 'More' });
    expect(showMoreBtn.getAttribute('aria-expanded')).toBe('false');
    await user.click(showMoreBtn);
    expect(within(dialog).getByRole('button', { name: 'Less' }).getAttribute('aria-expanded')).toBe(
      'true',
    );

    // Rows appear in server order: In your library -> Request -> Directed.
    const rowHeadings = within(dialog)
      .getAllByRole('heading', { level: 2 })
      .map((el) => el.textContent);
    expect(rowHeadings).toEqual(['In your library', 'Request', 'Directed']);

    // Availability LEDs render for available, requested, and partial credits.
    expect(within(dialog).getByRole('img', { name: 'Available' })).toBeTruthy();
    expect(within(dialog).getByRole('img', { name: 'Requested' })).toBeTruthy();
    expect(within(dialog).getByRole('img', { name: 'Partially available' })).toBeTruthy();
  });

  it('clicking a title in the person window stacks the title window; X returns to the person window; Back returns again', async () => {
    const { calls } = stubFetch({
      'GET /api/people/seerr/287': BRAD_PITT_PAGE,
      'GET /api/requests/media/detail/movie/550': FIGHT_CLUB_DETAIL,
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
    });

    const { user } = renderWithProviders(
      <DetailLauncherHarness initialRef={personRef('seerr', '287')} />,
    );

    await user.click(screen.getByRole('button', { name: 'Launch initial window' }));

    const personDialog = await screen.findByRole('dialog');
    const fightClubBtn = await within(personDialog).findByRole('button', {
      name: 'Open Fight Club',
    });
    await user.click(fightClubBtn);

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/requests/media/detail/movie/550'),
      ).toBe(true);
    });

    // Only the top title window is exposed; person window stays stacked beneath it.
    const topDialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(topDialog).getByRole('heading', { level: 3, name: 'Fight Club' })).toBeTruthy();
    });

    // X closes only the title window and reveals the person window underneath.
    await user.click(within(topDialog).getByRole('button', { name: 'Close media details' }));

    const restoredPersonDialog = await screen.findByRole('dialog');
    expect(
      within(restoredPersonDialog).getByRole('heading', { level: 3, name: 'Brad Pitt' }),
    ).toBeTruthy();

    // Browser Back pops the person window too.
    await browserBack();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('clicking a cast member in a movie window stacks the person window over it; X returns to the movie', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/media/detail/movie/550': FIGHT_CLUB_DETAIL,
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
      'GET /api/people/seerr/287': BRAD_PITT_PAGE,
    });

    const { user } = renderWithProviders(
      <DetailLauncherHarness initialRef={seerrRef('movie', 550)} />,
    );

    await user.click(screen.getByRole('button', { name: 'Launch initial window' }));

    const movieDialog = await screen.findByRole('dialog');
    const castBtn = await within(movieDialog).findByRole('button', { name: 'View Brad Pitt' });
    await user.click(castBtn);

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'GET' && c.path === '/api/people/seerr/287')).toBe(
        true,
      );
    });

    const personDialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(personDialog).getByRole('heading', { level: 3, name: 'Brad Pitt' })).toBeTruthy();
    });

    // Close the person window with X -> returns to Fight Club movie window.
    await user.click(within(personDialog).getByRole('button', { name: 'Close person details' }));

    const returnedMovieDialog = await screen.findByRole('dialog');
    expect(
      within(returnedMovieDialog).getByRole('heading', { level: 3, name: 'Fight Club' }),
    ).toBeTruthy();
  });

  it('author name and More by in a book window open the author person window', async () => {
    const encodedAuthorPath = `/api/people/book-authors/${encodeURIComponent(
      encodeURIComponent('Andy Weir'),
    )}`;
    const navigate = vi.fn();
    const { calls } = stubFetch({
      [`GET ${encodedAuthorPath}`]: ANDY_WEIR_PAGE,
    });

    const { user } = renderWithProviders(
      <DetailLauncherHarness initialRef={bookRef(PROJECT_HAIL_MARY)} navigate={navigate} />,
    );

    await user.click(screen.getByRole('button', { name: 'Launch initial window' }));

    const bookDialog = await screen.findByRole('dialog');
    // Multi-author string split on ";" renders one button per author.
    expect(within(bookDialog).getByRole('button', { name: 'Open Andy Weir' })).toBeTruthy();
    expect(within(bookDialog).getByRole('button', { name: 'Open Blake Crouch' })).toBeTruthy();

    await user.click(within(bookDialog).getByRole('button', { name: 'Open Andy Weir' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'GET' && c.path === encodedAuthorPath)).toBe(true);
    });

    const authorDialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(authorDialog).getByRole('heading', { level: 3, name: 'Andy Weir' })).toBeTruthy();
    });

    // X pops back to the book window.
    await user.click(within(authorDialog).getByRole('button', { name: 'Close person details' }));
    const restoredBookDialog = await screen.findByRole('dialog');
    expect(
      within(restoredBookDialog).getByRole('heading', { level: 3, name: 'Project Hail Mary' }),
    ).toBeTruthy();

    // "More by Andy Weir" tool action also stacks the author person window (does not navigate).
    await user.click(within(restoredBookDialog).getByRole('button', { name: 'More by Andy Weir' }));
    const authorDialogAgain = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(
        within(authorDialogAgain).getByRole('heading', { level: 3, name: 'Andy Weir' }),
      ).toBeTruthy();
    });
    expect(navigate).not.toHaveBeenCalled();

    // Clicking a seeded book credit in the author window stacks the book window cleanly.
    const creditBtn = within(authorDialogAgain).getByRole('button', {
      name: 'Open Project Hail Mary',
    });
    await user.click(creditBtn);
    const stackedBookDialog = await screen.findByRole('dialog');
    expect(
      within(stackedBookDialog).getByRole('heading', { level: 3, name: 'Project Hail Mary' }),
    ).toBeTruthy();
  });

  it('narrator name opens the narrator window', async () => {
    const encodedNarratorPath = `/api/people/audiobook-narrators/${encodeURIComponent(
      encodeURIComponent('Ray Porter'),
    )}`;
    const { calls } = stubFetch({
      [`GET ${encodedNarratorPath}`]: RAY_PORTER_PAGE,
    });

    const { user } = renderWithProviders(
      <DetailLauncherHarness initialRef={audiobookRef(AUDIOBOOK_ITEM)} />,
    );

    await user.click(screen.getByRole('button', { name: 'Launch initial window' }));

    const audioDialog = await screen.findByRole('dialog');
    expect(within(audioDialog).getByRole('button', { name: 'Open Ray Porter' })).toBeTruthy();
    expect(within(audioDialog).getByRole('button', { name: 'Open Scott Brick' })).toBeTruthy();

    await user.click(within(audioDialog).getByRole('button', { name: 'Open Ray Porter' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'GET' && c.path === encodedNarratorPath)).toBe(true);
    });

    const narratorDialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(
        within(narratorDialog).getByRole('heading', { level: 3, name: 'Ray Porter' }),
      ).toBeTruthy();
    });

    // Closing narrator window returns to the audiobook window.
    await user.click(within(narratorDialog).getByRole('button', { name: 'Close person details' }));
    const returnedAudioDialog = await screen.findByRole('dialog');
    expect(
      within(returnedAudioDialog).getByRole('heading', {
        level: 3,
        name: 'Project Hail Mary (Audio)',
      }),
    ).toBeTruthy();
  });

  it('an artist hit with openRef opens the artist window and music album artist link stacks it', async () => {
    const { calls } = stubFetch({
      'GET /api/people/search?q=daft+punk': DAFT_PUNK_SEARCH,
      'GET /api/requests/music/detail/artist/art-1': DAFT_PUNK_ARTIST,
      'GET /api/requests/music/detail/album/alb-1': DAFT_PUNK_ALBUM,
      'GET /api/requests/music/artist-profile?discoveryId=art-1': errorResponse(404, 'No profile'),
      'GET /api/requests/music/store-links': { links: [] },
    });

    const { user } = renderWithProviders(<SearchAndDetailHarness query="daft punk" />);

    const artistHitBtn = await screen.findByRole('button', { name: 'Open Daft Punk' });
    await user.click(artistHitBtn);

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/requests/music/detail/artist/art-1'),
      ).toBe(true);
    });
    // Must not call /api/people/trackseerr/... when openRef is provided.
    expect(calls.some((c) => c.path.startsWith('/api/people/trackseerr/'))).toBe(false);

    const artistDialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(
        within(artistDialog).getAllByRole('heading', { level: 3, name: 'Daft Punk' }).length,
      ).toBeGreaterThan(0);
    });

    // Also verify artist link inside a music album window stacks over the album window.
    cleanup();
    resetLayersForTests();
    const { user: user2 } = renderWithProviders(
      <DetailLauncherHarness initialRef={musicRef('album', 'alb-1')} />,
    );
    await user2.click(screen.getByRole('button', { name: 'Launch initial window' }));
    const albumDialog = await screen.findByRole('dialog');
    const viewArtistBtn = await within(albumDialog).findByRole('button', { name: 'View artist' });
    await user2.click(viewArtistBtn);

    const stackedArtistDialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(
        within(stackedArtistDialog).getAllByRole('heading', { level: 3, name: 'Daft Punk' }).length,
      ).toBeGreaterThan(0);
    });

    // X closes the artist window and returns to the album window.
    await user2.click(
      within(stackedArtistDialog).getByRole('button', { name: 'Close music detail modal' }),
    );
    const restoredAlbumDialog = await screen.findByRole('dialog');
    expect(
      within(restoredAlbumDialog).getAllByRole('heading', { level: 3, name: 'Discovery' }).length,
    ).toBeGreaterThan(0);
  });

  it('404 and error states render', async () => {
    const provider = createPeopleProvider();
    expect(provider.canOpen(personRef('seerr', '404'))).toBe(true);
    expect(provider.canOpen(personRef('seerr', ''))).toBe(false);

    stubFetch({
      'GET /api/people/seerr/404': errorResponse(404, 'Person not found'),
      'GET /api/people/seerr/500': errorResponse(502, 'Unable to load person'),
    });

    const onClose = vi.fn();
    const { rerender } = renderWithProviders(
      <PersonDetailModal
        sourceId="seerr"
        personId="404"
        ctx={{
          onClose,
          openDetail: vi.fn(),
          csrfToken: 'csrf-1',
          onNavigate: vi.fn(),
          isAdmin: false,
        }}
      />,
    );

    expect(await screen.findByText('This person could not be found.')).toBeTruthy();

    rerender(
      <PersonDetailModal
        sourceId="seerr"
        personId="500"
        ctx={{
          onClose,
          openDetail: vi.fn(),
          csrfToken: 'csrf-1',
          onNavigate: vi.fn(),
          isAdmin: false,
        }}
      />,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load this person.');
  });
});
