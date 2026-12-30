import { createRef, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookItem,
  BookSearchResult,
  MusicDiscoveryItem,
  SeerrMediaItem,
} from '@homelobby/shared';
import {
  bookSearchResultToDiscoverItem,
  createDefaultSearchRegistry,
  executeSearch,
  type SearchProviderDeps,
  type SearchRenderContext,
} from '../../search';
import { ArtCard } from '../ui';
import { DiscoverSearchResults } from '../views/DiscoverSearchResults';
import { DiscoverView } from '../views/DiscoverView';
import { buildSearchState } from './search-test-utils';
import { ALL_FEATURES } from './all-features';

function makeSeerrItem(overrides: Partial<SeerrMediaItem> = {}): SeerrMediaItem {
  return {
    id: 101,
    mediaType: 'movie',
    title: 'Dune: Part Two',
    overview: 'A mythic journey.',
    releaseDate: '2024-03-01',
    voteAverage: 8.4,
    posterUrl: '/poster.jpg',
    backdropUrl: null,
    status: 'unknown',
    ...overrides,
  };
}

function makeMusicItem(overrides: Partial<MusicDiscoveryItem> = {}): MusicDiscoveryItem {
  return {
    id: 'alb-1',
    itemType: 'album',
    title: 'Random Access Memories',
    artist: 'Daft Punk',
    album: 'Random Access Memories',
    coverUrl: '/cover.jpg',
    releaseDate: '2013-05-17',
    status: null,
    requestStatus: null,
    albumDiscoveryId: 'alb-1',
    artistDiscoveryId: 'art-1',
    ...overrides,
  };
}

function makeLibraryBook(overrides: Partial<BookItem> = {}): BookItem {
  return {
    id: 42,
    title: 'Dune',
    authors: ['Frank Herbert'],
    summary: 'Desert planet Arrakis.',
    published: '1965-08-01',
    categories: ['Sci-Fi'],
    hasCover: true,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    ...overrides,
  };
}

function makeAudiobook(overrides: Partial<AudiobookItem> = {}): AudiobookItem {
  return {
    id: 'abs-1',
    libraryId: 'lib-1',
    title: 'Dune: Audiobook Edition',
    subtitle: null,
    authors: ['Frank Herbert'],
    narrators: ['Scott Brick'],
    seriesName: 'Dune #1',
    publishedYear: '2007',
    description: 'Desert planet Arrakis.',
    genres: ['Sci-Fi'],
    durationSeconds: 75600,
    numChapters: 45,
    addedAt: '2026-01-01T00:00:00.000Z',
    coverUrl: '/api/audiobooks/abs-1/cover',
    downloadUrl: '/api/audiobooks/abs-1/download',
    ...overrides,
  };
}

function makeRequestableBook(overrides: Partial<BookSearchResult> = {}): BookSearchResult {
  return {
    externalId: 'ol-999',
    title: 'Children of Dune',
    authors: ['Frank Herbert'],
    publishYear: 1976,
    isbn: '9780441104024',
    coverUrl: 'https://covers.example.org/dune.jpg',
    provider: 'shelfmark',
    ...overrides,
  };
}

interface FakeData {
  readonly media?: SeerrMediaItem[];
  readonly albums?: MusicDiscoveryItem[];
  readonly books?: BookItem[];
  readonly audiobooks?: AudiobookItem[];
  readonly requestable?: BookSearchResult[];
}

function fakeDeps(data: FakeData): SearchProviderDeps {
  return {
    searchPeopleFn: vi.fn().mockResolvedValue({ people: [], sources: [] }),
    fetchMediaDiscoverFn: vi.fn().mockResolvedValue({
      configured: true,
      feed: 'trending',
      query: 'q',
      page: 1,
      totalPages: 1,
      results: data.media ?? [],
    }),
    searchMusicUnifiedFn: vi.fn().mockResolvedValue({
      configured: true,
      query: 'q',
      artists: [],
      albums: data.albums ?? [],
      tracks: [],
    }),
    fetchMusicLibraryAlbumsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
    fetchMusicLibraryArtistsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
    fetchBooksFn: vi.fn().mockResolvedValue({
      configured: true,
      feed: 'all',
      query: 'q',
      books: data.books ?? [],
      hasMore: false,
      nextOffset: null,
    }),
    fetchAudiobooksFn: vi.fn().mockResolvedValue({
      configured: true,
      items: data.audiobooks ?? [],
      total: (data.audiobooks ?? []).length,
    }),
    searchRequestableBooksFn: vi.fn().mockResolvedValue({
      query: 'q',
      source: 'shelfmark',
      results: data.requestable ?? [],
    }),
    fetchComicsFn: vi.fn().mockResolvedValue({
      configured: false,
      items: [],
      hasMore: false,
      libraries: [],
    }),
    fetchPodcastsFn: vi.fn().mockResolvedValue({
      configured: false,
      items: [],
      hasMore: false,
    }),
  };
}

async function run(query: string, deps: SearchProviderDeps) {
  return executeSearch(
    query,
    new AbortController().signal,
    createDefaultSearchRegistry(deps),
    ALL_FEATURES,
  );
}

function groupItems(result: Awaited<ReturnType<typeof run>>, id: string): readonly unknown[] {
  return result.groups.find((group) => group.id === id)?.items ?? [];
}

describe('default search registry', () => {
  it('returns inactive empty data when query is shorter than 2 characters', async () => {
    const fetchMedia = vi.fn();
    const searchMusic = vi.fn();
    const fetchBooks = vi.fn();
    const fetchAudiobooks = vi.fn();
    const searchReqBooks = vi.fn();

    const result = await run('a', {
      fetchMediaDiscoverFn: fetchMedia,
      searchMusicUnifiedFn: searchMusic,
      fetchBooksFn: fetchBooks,
      fetchAudiobooksFn: fetchAudiobooks,
      searchRequestableBooksFn: searchReqBooks,
    });

    expect(fetchMedia).not.toHaveBeenCalled();
    expect(searchMusic).not.toHaveBeenCalled();
    expect(fetchBooks).not.toHaveBeenCalled();
    expect(fetchAudiobooks).not.toHaveBeenCalled();
    expect(searchReqBooks).not.toHaveBeenCalled();
    expect(result.groups).toEqual([]);
    expect(result.error).toBeNull();
  });

  it('queries all 5 services in parallel and aggregates results', async () => {
    const mediaItem = makeSeerrItem();
    const albumItem = makeMusicItem();
    const artistItem = makeMusicItem({
      id: 'art-1',
      itemType: 'artist',
      title: 'Daft Punk',
      album: null,
    });
    const libBook = makeLibraryBook();
    const libAudiobook = makeAudiobook();
    const reqBook = makeRequestableBook();

    const fetchMedia = vi.fn().mockResolvedValue({
      configured: true,
      feed: 'trending',
      query: 'dune',
      page: 1,
      totalPages: 1,
      results: [mediaItem],
    });
    const searchMusic = vi.fn().mockResolvedValue({
      configured: true,
      query: 'dune',
      artists: [artistItem],
      albums: [albumItem],
      tracks: [],
    });
    const fetchBooks = vi.fn().mockResolvedValue({
      configured: true,
      feed: 'all',
      query: 'dune',
      books: [libBook],
      hasMore: false,
      nextOffset: null,
    });
    const fetchAudiobooks = vi.fn().mockResolvedValue({
      configured: true,
      items: [libAudiobook],
      total: 1,
    });
    const searchReqBooks = vi.fn().mockResolvedValue({
      query: 'dune',
      source: 'shelfmark',
      results: [reqBook],
    });

    const result = await run('dune', {
      fetchMediaDiscoverFn: fetchMedia,
      searchMusicUnifiedFn: searchMusic,
      fetchBooksFn: fetchBooks,
      fetchAudiobooksFn: fetchAudiobooks,
      searchRequestableBooksFn: searchReqBooks,
    });

    expect(fetchMedia).toHaveBeenCalledWith({ query: 'dune' }, expect.any(Function));
    expect(searchMusic).toHaveBeenCalledWith('dune', expect.any(Function));
    expect(fetchBooks).toHaveBeenCalledWith({ feed: 'all', query: 'dune' }, expect.any(Function));
    expect(fetchAudiobooks).toHaveBeenCalledWith({ q: 'dune', limit: 16 }, expect.any(Function));
    expect(searchReqBooks).toHaveBeenCalledWith('dune', expect.any(Function));

    expect(result.groups.map((group) => group.id)).toEqual([
      'media',
      'music',
      'library-books',
      'library-audiobooks',
      'requestable-books',
    ]);
    expect(groupItems(result, 'media')).toEqual([mediaItem]);
    expect(groupItems(result, 'music')).toEqual([albumItem, artistItem]);
    expect(groupItems(result, 'library-books')).toEqual([libBook]);
    expect(groupItems(result, 'library-audiobooks')).toEqual([libAudiobook]);
    expect(groupItems(result, 'requestable-books')).toEqual([reqBook]);
    expect(result.error).toBeNull();
  });

  it('handles partial service failures gracefully without failing other services', async () => {
    const mediaItem = makeSeerrItem();
    const libBook = makeLibraryBook();
    const libAudiobook = makeAudiobook();

    const fetchMedia = vi.fn().mockResolvedValue({
      configured: true,
      feed: 'trending',
      query: 'dune',
      page: 1,
      totalPages: 1,
      results: [mediaItem],
    });
    const searchMusic = vi.fn().mockRejectedValue(new Error('TrackSeerr offline'));
    const fetchBooks = vi.fn().mockResolvedValue({
      configured: true,
      feed: 'all',
      query: 'dune',
      books: [libBook],
      hasMore: false,
      nextOffset: null,
    });
    const fetchAudiobooks = vi.fn().mockResolvedValue({
      configured: true,
      items: [libAudiobook],
      total: 1,
    });
    const searchReqBooks = vi.fn().mockRejectedValue(new Error('Shelfmark unconfigured'));

    const result = await run('dune', {
      fetchMediaDiscoverFn: fetchMedia,
      searchMusicUnifiedFn: searchMusic,
      fetchBooksFn: fetchBooks,
      fetchAudiobooksFn: fetchAudiobooks,
      searchRequestableBooksFn: searchReqBooks,
    });

    expect(groupItems(result, 'media')).toEqual([mediaItem]);
    expect(groupItems(result, 'library-books')).toEqual([libBook]);
    expect(groupItems(result, 'library-audiobooks')).toEqual([libAudiobook]);
    expect(groupItems(result, 'music')).toEqual([]);
    expect(groupItems(result, 'requestable-books')).toEqual([]);
    expect(result.error).toBeNull();
  });

  it('surfaces error when all 5 services fail', async () => {
    const result = await run('dune', {
      searchPeopleFn: vi.fn().mockRejectedValue(new Error('Seerr down')),
      fetchMediaDiscoverFn: vi.fn().mockRejectedValue(new Error('Seerr down')),
      searchMusicUnifiedFn: vi.fn().mockRejectedValue(new Error('Music down')),
      fetchBooksFn: vi.fn().mockRejectedValue(new Error('Books down')),
      fetchAudiobooksFn: vi.fn().mockRejectedValue(new Error('Audiobookshelf down')),
      searchRequestableBooksFn: vi.fn().mockRejectedValue(new Error('Shelfmark down')),
    });

    expect(result.error).toBe('Seerr down');
    expect(result.groups).toEqual([]);
  });
});

describe('DiscoverView & DiscoverSearchResults unified search UI', () => {
  it('renders unified search form with updated placeholder and Discover rails when inactive', () => {
    const html = renderToStaticMarkup(
      <DiscoverView
        availableFeatures={ALL_FEATURES}
        active={false}
        isAdmin={false}
        csrfToken="csrf-1"
        userId={1}
        onNavigate={vi.fn()}
      />,
    );

    expect(html).toContain('<form');
    expect(html).toContain('Search movies, TV, music &amp; books…');
    expect(html).not.toContain('Clear search');
  });

  it('renders summary bar, domain filter chips, and all 5 result rows using shared primitives', async () => {
    const scrollRef = createRef<HTMLDivElement>();
    const searchState = await buildSearchState(
      createDefaultSearchRegistry(
        fakeDeps({
          media: [makeSeerrItem()],
          albums: [makeMusicItem()],
          books: [makeLibraryBook()],
          audiobooks: [makeAudiobook()],
          requestable: [makeRequestableBook()],
        }),
      ),
    );
    const html = renderToStaticMarkup(
      <DiscoverSearchResults
        query="dune"
        search={searchState}
        domainFilter="all"
        onChangeDomainFilter={vi.fn()}
        onClearSearch={vi.fn()}
        scrollContainerRef={scrollRef}
        onOpenSeerrDetail={vi.fn()}
        onOpenMusicDetail={vi.fn()}
        onRequestMusicItem={vi.fn().mockResolvedValue(undefined)}
        musicRequestingId={null}
        onOpenLibraryBook={vi.fn()}
        onOpenAudiobook={vi.fn()}
        onRequestBook={vi.fn().mockResolvedValue(undefined)}
        requestingBookId={null}
        requestedBookIds={new Set(['ol-999'])}
        bookRequestError={null}
        canRequest={true}
      />,
    );

    expect(html).toContain('All (5)');
    expect(html).toContain('Movies &amp; TV (1)');
    expect(html).toContain('Music (1)');
    expect(html).toContain('Books (3)');
    expect(html).toContain('Clear search');

    expect(html).toContain('Dune: Part Two');
    expect(html).toContain('Random Access Memories');
    expect(html).toContain('Frank Herbert');
    expect(html).toContain('In book library');
    expect(html).toContain('In your audiobook library');
    expect(html).toContain('Dune: Audiobook Edition');
    expect(html).toContain('Request Books &amp; Audiobooks');
    expect(html).toContain('Children of Dune');
    expect(html).toContain('Requested');
  });

  it('renders Obsidian empty state when search returns zero results', async () => {
    const scrollRef = createRef<HTMLDivElement>();
    const searchState = await buildSearchState(createDefaultSearchRegistry(fakeDeps({})), 'xyznonexistent');
    const html = renderToStaticMarkup(
      <DiscoverSearchResults
        query="xyznonexistent"
        search={searchState}
        domainFilter="all"
        onChangeDomainFilter={vi.fn()}
        onClearSearch={vi.fn()}
        scrollContainerRef={scrollRef}
        onOpenSeerrDetail={vi.fn()}
        onOpenMusicDetail={vi.fn()}
        onRequestMusicItem={vi.fn().mockResolvedValue(undefined)}
        musicRequestingId={null}
        onOpenLibraryBook={vi.fn()}
        onOpenAudiobook={vi.fn()}
        onRequestBook={vi.fn().mockResolvedValue(undefined)}
        requestingBookId={null}
        requestedBookIds={new Set()}
        bookRequestError={null}
        canRequest={true}
      />,
    );

    expect(html).toContain('No results found');
    expect(html).toContain('Clear search');
  });

  it('does not render an inline alert banner above results for bookRequestError (errors float as toasts)', async () => {
    const scrollRef = createRef<HTMLDivElement>();
    const searchState = await buildSearchState(
      createDefaultSearchRegistry(fakeDeps({ requestable: [makeRequestableBook()] })),
    );
    const html = renderToStaticMarkup(
      <DiscoverSearchResults
        query="dune"
        search={searchState}
        domainFilter="all"
        onChangeDomainFilter={vi.fn()}
        onClearSearch={vi.fn()}
        scrollContainerRef={scrollRef}
        onOpenSeerrDetail={vi.fn()}
        onOpenMusicDetail={vi.fn()}
        onRequestMusicItem={vi.fn().mockResolvedValue(undefined)}
        musicRequestingId={null}
        onOpenLibraryBook={vi.fn()}
        onOpenAudiobook={vi.fn()}
        onRequestBook={vi.fn().mockResolvedValue(undefined)}
        requestingBookId={null}
        requestedBookIds={new Set()}
        bookRequestError="Book request service unavailable"
        canRequest={true}
      />,
    );

    expect(html).not.toContain('Book request service unavailable');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('Children of Dune');
  });

  it('converts BookSearchResult via bookSearchResultToDiscoverItem (provider, rating parsing, nulls)', () => {
    const hardcover = bookSearchResultToDiscoverItem(
      makeRequestableBook({
        externalId: 'hc-123',
        provider: 'Hardcover',
        rating: '4.35',
        description: 'Sandworms.',
        seriesName: 'Dune',
        seriesPosition: 3,
      }),
    );
    expect(hardcover).toEqual({
      id: 'hc-123',
      title: 'Children of Dune',
      authors: ['Frank Herbert'],
      year: 1976,
      coverUrl: 'https://covers.example.org/dune.jpg',
      description: 'Sandworms.',
      rating: 4.35,
      isbn: '9780441104024',
      seriesName: 'Dune',
      seriesPosition: 3,
      provider: 'hardcover',
    });

    const openLibraryNulls = bookSearchResultToDiscoverItem(
      makeRequestableBook({
        provider: null,
        rating: 'not-a-number',
        description: undefined,
        seriesName: undefined,
        seriesPosition: undefined,
      }),
    );
    expect(openLibraryNulls.provider).toBe('openlibrary');
    expect(openLibraryNulls.rating).toBeNull();
    expect(openLibraryNulls.description).toBeNull();
    expect(openLibraryNulls.seriesName).toBeNull();
    expect(openLibraryNulls.seriesPosition).toBeNull();

    const blankRating = bookSearchResultToDiscoverItem(
      makeRequestableBook({ rating: '   ' }),
    );
    expect(blankRating.rating).toBeNull();
  });

  it('opens the title window for a requestable book search result', async () => {
    const book = makeRequestableBook({ provider: 'hardcover', rating: '4.2' });
    const searchState = await buildSearchState(
      createDefaultSearchRegistry(fakeDeps({ requestable: [book] })),
    );
    const bookGroup = searchState.groups.find((g) => g.id === 'requestable-books');
    expect(bookGroup).toBeDefined();

    const onOpenDiscoverBook = vi.fn();
    const baseCtx: SearchRenderContext = {
      domainFilter: 'all',
      focusedKey: null,
      registerRowRef: vi.fn(),
      canRequest: true,
      onOpenSeerrDetail: vi.fn(),
      onOpenMusicDetail: vi.fn(),
      onRequestMusicItem: vi.fn().mockResolvedValue(undefined),
      musicRequestingId: null,
      onOpenLibraryBook: vi.fn(),
      onOpenAudiobook: vi.fn(),
      onOpenDiscoverBook,
      onRequestBook: vi.fn().mockResolvedValue(undefined),
      requestingBookId: null,
      requestedBookIds: new Set(),
    };

    const findFirstArtCard = (node: unknown): ReactElement | null => {
      if (Array.isArray(node)) {
        for (const child of node) {
          const found = findFirstArtCard(child);
          if (found) return found;
        }
        return null;
      }
      if (!isValidElement(node)) {
        return null;
      }
      if (node.type === ArtCard) {
        return node;
      }
      const props: unknown = node.props;
      if (typeof props === 'object' && props !== null && 'children' in props) {
        return findFirstArtCard((props as { readonly children?: unknown }).children);
      }
      return null;
    };

    const ebookCard = findFirstArtCard(bookGroup?.render(baseCtx));
    expect(ebookCard).not.toBeNull();
    const ebookProps = ebookCard?.props as { readonly onOpen?: () => void };
    expect(typeof ebookProps.onOpen).toBe('function');
    ebookProps.onOpen?.();

    const expectedItem = bookSearchResultToDiscoverItem(book);
    expect(onOpenDiscoverBook).toHaveBeenCalledWith(expectedItem, 'ebook');

    onOpenDiscoverBook.mockClear();
    const audiobookCard = findFirstArtCard(
      bookGroup?.render({ ...baseCtx, domainFilter: 'audiobooks' }),
    );
    expect(audiobookCard).not.toBeNull();
    const audiobookProps = audiobookCard?.props as { readonly onOpen?: () => void };
    audiobookProps.onOpen?.();
    expect(onOpenDiscoverBook).toHaveBeenCalledWith(expectedItem, 'audiobook');
  });
});
