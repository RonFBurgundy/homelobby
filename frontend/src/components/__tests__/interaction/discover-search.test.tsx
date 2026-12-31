// @vitest-environment happy-dom
import { useRef } from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BookItem,
  BookSearchResult,
  MediaBackendInfo,
  MediaRequestOptions,
  SeerrMediaDetail,
  SeerrMediaItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import {
  DetailHost,
  createDefaultDetailRegistry,
  discoverBookRef,
  useDetailHost,
} from '../../../detail';
import { createDetailOpeners } from '../../../discover/detailOpeners';
import { FeaturesProvider } from '../../../features';
import { libraryFormatsStore, type LibraryFormatsLookup } from '../../../hooks/useLibraryFormats';
import { useUnifiedSearch } from '../../../hooks/useUnifiedSearch';
import {
  createDefaultSearchRegistry,
  createSearchRegistry,
  type SearchProvider,
  type SearchProviderDeps,
  type SearchRegistry,
} from '../../../search';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { DiscoverSearchResults } from '../../views/DiscoverSearchResults';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';

const fakeSearch = vi.hoisted(() => ({ registry: null as unknown }));

vi.mock('../../../search', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../search')>();
  return {
    ...actual,
    getDefaultSearchRegistry: (): SearchRegistry =>
      (fakeSearch.registry as SearchRegistry | null) ?? actual.getDefaultSearchRegistry(),
  };
});

const AVAILABLE_FEATURES = new Set(['movies_tv', 'books', 'issues']);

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

const MOVIE_ITEM: SeerrMediaItem = {
  id: 693134,
  mediaType: 'movie',
  title: 'Dune: Part Two',
  overview: 'Paul Atreides unites with the Fremen.',
  releaseDate: '2024-02-27',
  posterUrl: null,
  voteAverage: 8.3,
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

const LIBRARY_BOOK: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const REQUESTABLE_BOOK: BookSearchResult = {
  externalId: 'ol-999',
  title: 'Children of Dune',
  authors: ['Frank Herbert'],
  publishYear: 1976,
  isbn: '9780441104024',
  coverUrl: null,
  provider: 'openlibrary',
  description: 'Third novel in the Dune series.',
  rating: '4.1',
  seriesName: 'Dune',
  seriesPosition: 3,
  sourceUrl: null,
};

function makeStubDeps(): SearchProviderDeps {
  return {
    searchPeopleFn: async () => ({ people: [], sources: [] }),
    fetchMediaDiscoverFn: async () => ({
      configured: true,
      feed: 'trending',
      query: 'dune',
      page: 1,
      totalPages: 1,
      results: [MOVIE_ITEM],
    }),
    fetchBooksFn: async () => ({
      configured: true,
      feed: 'all',
      query: 'dune',
      books: [LIBRARY_BOOK],
      hasMore: false,
      nextOffset: null,
    }),
    searchRequestableBooksFn: async () => ({
      query: 'dune',
      source: 'openlibrary',
      results: [REQUESTABLE_BOOK],
    }),
  };
}

function SearchHarness() {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const registry = useRef(createDefaultSearchRegistry(makeStubDeps())).current;
  const search = useUnifiedSearch({
    query: 'dune',
    enabled: true,
    available: AVAILABLE_FEATURES,
    debounceMs: 0,
    registry,
  });
  const detailHost = useDetailHost();
  const openers = createDetailOpeners(detailHost.openDetail);
  const detailRegistry = useRef(createDefaultDetailRegistry()).current;

  return (
    <FeaturesProvider available={AVAILABLE_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        openDetail={detailHost.openDetail}
        mediaBackend={SEERR_BACKEND}
        initialQuotas={[]}
        skipFetch
      >
        <div ref={scrollContainerRef}>
          <DiscoverSearchResults
            query="dune"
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
          onNavigate={vi.fn()}
        />
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

describe('DiscoverSearchResults interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clicking a requestable book result opens its title window', async () => {
    const { user } = renderWithProviders(<SearchHarness />);

    const cardBtn = await screen.findByRole('button', { name: 'Children of Dune' });
    await user.click(cardBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'Children of Dune' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Request eBook' })).toBeTruthy();
  });

  it('clicking a library book result opens its title window', async () => {
    const { user } = renderWithProviders(<SearchHarness />);

    const cardBtn = await screen.findByRole('button', { name: 'Dune' });
    await user.click(cardBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'Dune' })).toBeTruthy();
    expect(within(dialog).getAllByRole('link', { name: 'Download Dune (EPUB)' }).length).toBeGreaterThan(0);
  });

  it('clicking a movie result fetches its details and opens its title window', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/media/detail/movie/693134': MOVIE_DETAIL,
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
    });

    const { user } = renderWithProviders(<SearchHarness />);

    const cardBtn = await screen.findByRole('button', { name: 'Dune: Part Two' });
    await user.click(cardBtn);

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/requests/media/detail/movie/693134'),
      ).toBe(true);
    });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('heading', { level: 3, name: 'Dune: Part Two' })).toBeTruthy();
    expect(await within(dialog).findByRole('button', { name: 'Request movie' })).toBeTruthy();
  });
});

const VIEW_FEATURES = new Set(['movies_tv', 'music', 'books', 'audiobooks']);

function fakeProvider(id: string, domain: string, order: number, title: string): SearchProvider {
  return {
    id,
    label: id,
    domain,
    order,
    search: async () => [
      {
        id,
        title,
        providerId: id,
        items: [title],
        render: (ctx) => (
          <button type="button" data-testid="fake-row">
            {ctx.domainFilter === 'audiobooks' ? `${title} (audio)` : title}
          </button>
        ),
      },
    ],
  };
}

function rowTitles(): string[] {
  return screen.queryAllByTestId('fake-row').map((row) => row.textContent ?? '');
}

describe('one search bar on every Discover type', () => {
  function renderView() {
    const registry = createSearchRegistry();
    registry.register(fakeProvider('fake-movies', 'media', 10, 'Movie row'));
    registry.register(fakeProvider('fake-music', 'music', 20, 'Music row'));
    registry.register(fakeProvider('fake-books', 'books', 30, 'Book row'));
    fakeSearch.registry = registry;
    const stub = stubFetch({
      'GET /api/requests/media/home': { configured: true, rows: [] },
      'GET /api/requests/media/genres/movie': { configured: true, mediaType: 'movie', genres: [] },
      'GET /api/account/discover-layout': { rows: [] },
    });
    const rendered = renderWithProviders(
      <FeaturesProvider available={VIEW_FEATURES}>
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
          <DiscoverWithTypeKeys
            active={true}
            isAdmin={false}
            csrfToken="csrf-1"
            userId={1}
            username="alice"
            availableFeatures={VIEW_FEATURES}
            onNavigate={vi.fn()}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );
    return { ...rendered, ...stub };
  }

  async function typeQuery(user: ReturnType<typeof renderView>['user']): Promise<void> {
    await user.type(screen.getByRole('searchbox'), 'dune');
    await screen.findAllByTestId('fake-row');
  }

  afterEach(async () => {
    cleanup();
    fakeSearch.registry = null;
    await libraryFormatsStore.flush();
    vi.unstubAllGlobals();
  });

  it('music chip: a movie query still shows movie results, after the music row', async () => {
    const { user } = renderView();

    await user.click(typeKey('Music'));
    await typeQuery(user);

    expect(rowTitles()).toEqual(['Music row', 'Movie row', 'Book row']);
    expect(screen.getByRole('button', { name: /^All \(/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('movies chip: typing replaces the movie feed with unified results', async () => {
    const { user, calls } = renderView();

    await user.click(typeKey('Movies'));
    await typeQuery(user);

    expect(rowTitles()).toEqual(['Movie row', 'Music row', 'Book row']);
    expect(
      calls.some((c) => c.path === '/api/requests/media/discover' && c.url.includes('query=')),
    ).toBe(false);

    const [clearInBox] = screen.getAllByRole('button', { name: 'Clear search' });
    if (!clearInBox) throw new Error('No clear button');
    await user.click(clearInBox);
    expect(rowTitles()).toEqual([]);
  });

  it('category chip still narrows, and changing page type resets it to All', async () => {
    const { user } = renderView();

    await typeQuery(user);
    await user.click(screen.getByRole('button', { name: /^Books \(/ }));
    expect(rowTitles()).toEqual(['Book row']);

    await user.click(typeKey('Music'));
    expect(rowTitles()).toEqual(['Music row', 'Movie row', 'Book row']);
  });

  it('audiobooks chip: results still render in audiobook terms without hiding others', async () => {
    const { user } = renderView();

    await user.click(typeKey('Audiobooks'));
    await typeQuery(user);

    expect(rowTitles()).toEqual(['Movie row (audio)', 'Music row (audio)', 'Book row (audio)']);
  });
});
