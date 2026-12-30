// @vitest-environment happy-dom
import { useRef } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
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
import type { LibraryFormatsLookup } from '../../../hooks/useLibraryFormats';
import { useUnifiedSearch } from '../../../hooks/useUnifiedSearch';
import { createDefaultSearchRegistry, type SearchProviderDeps } from '../../../search';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { DiscoverSearchResults } from '../../views/DiscoverSearchResults';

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
