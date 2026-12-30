import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  IssueProviderInfo,
  IssueSummary,
  MusicDetailResponse,
  MusicDiscoveryItem,
  SeerrMediaItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../actions';
import type { UseBooksResult } from '../../hooks';
import {
  createLocalMediaIssue,
  fetchAudiobooks,
  fetchBookDiscover,
  fetchLocalMediaIssues,
  updateLocalMediaIssue,
} from '../../services';
import {
  AudiobookCoverCard,
  AudiobookDetailModal,
  BookCoverCard,
  BookDetailModal,
  BookRequestModal,
  MediaPosterCard,
  MusicCoverCard,
  ReportIssueModal,
  episodeOptions,
  SeeMoreCard,
} from '../media';
import { buildSearchState } from './search-test-utils';
import { createEscapeKeyHandler } from '../media/AudiobookDetailModal';
import { AudiobooksView, SavedAudiobooksGrid } from '../views/AudiobooksView';
import { BooksView, SavedBooksGrid } from '../views/BooksView';
import { openSavedLibraryItem } from '../views/savedLibraryOpener';
import { DiscoverBookPosterCard } from '../../discover/DiscoverBookPosterCard';
import { FeaturesProvider } from '../../features';
import { createDefaultSearchRegistry } from '../../search';
import { DiscoverSearchResults } from '../views/DiscoverSearchResults';
import { DiscoverView } from '../views/DiscoverView';
import { IssuesView } from '../views/IssuesView';
import { IssueListRow } from '../views/IssuesView';
import { buildBookReport, buildMusicReport, type ReportIssueDescriptor } from '../views/issues/issuesRegistry';
import { RequestGroupRow, RequestListRow, type UnifiedRequestItem } from '../views/MyRequestsView';
import { MusicDetailModal } from '../views/requests/MusicDetailModal';
import { SeerrRequestsPanel } from '../views/requests/SeerrRequestsPanel';
import { TrackseerrRequestsPanel } from '../views/requests/TrackseerrRequestsPanel';
import { ALL_FEATURES } from './all-features';

function makeBooksState(overrides: Partial<UseBooksResult> = {}): UseBooksResult {
  return {
    configured: true,
    smtpConfigured: true,
    mode: 'new',
    setMode: vi.fn(),
    query: '',
    setQuery: vi.fn(),
    books: [],
    loading: false,
    loadingMore: false,
    hasMore: false,
    loadMore: vi.fn(),
    error: null,
    bookmarks: [],
    bookmarkedIds: new Set<number>(),
    downloads: [],
    ereaderDevices: [],
    ereaderMutating: false,
    sendingBookId: null,
    sendFeedback: null,
    clearSendFeedback: vi.fn(),
    toggleBookmark: vi.fn().mockResolvedValue(true),
    removeBookmarkById: vi.fn().mockResolvedValue(undefined),
    addEreaderDevice: vi.fn().mockResolvedValue(undefined),
    removeEreaderDevice: vi.fn().mockResolvedValue(undefined),
    sendToEreader: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn(),
    refreshActivity: vi.fn(),
    ...overrides,
  };
}

describe('Shared media primitives', () => {
  it('renders SeeMoreCard in poster and square variants', () => {
    const posterHtml = renderToStaticMarkup(
      <SeeMoreCard
        variant="poster"
        label="Browse Movies & TV"
        subtitle="All movies & shows"
        onClick={vi.fn()}
      />,
    );
    expect(posterHtml).toContain('aspect-[2/3]');
    expect(posterHtml).toContain('Browse Movies &amp; TV');
    expect(posterHtml).toContain('All movies &amp; shows');

    const squareHtml = renderToStaticMarkup(
      <SeeMoreCard
        variant="square"
        label="View All"
        subtitle="Expand row"
        onClick={vi.fn()}
      />,
    );
    expect(squareHtml).toContain('aspect-square');
    expect(squareHtml).toContain('View All');
    expect(squareHtml).toContain('Expand row');
  });

  it('renders MediaPosterCard with Obsidian status pill and rating', () => {
    const item: SeerrMediaItem = {
      id: 42,
      mediaType: 'movie',
      title: 'Blade Runner 2049',
      overview: 'A young blade runner discovers a long-buried secret.',
      posterUrl: null,
      backdropUrl: null,
      releaseDate: '2017-10-06',
      voteAverage: 8.1,
      status: 'available',
    };
    const html = renderToStaticMarkup(<MediaPosterCard item={item} onOpen={vi.fn()} />);
    expect(html).toContain('Blade Runner 2049');
    expect(html).toContain('2017');
    expect(html).toContain('8.1');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Available"');
    expect(html).toContain('data-led-state="available"');
  });

  it('renders MusicCoverCard with type badge and artist', () => {
    const item: MusicDiscoveryItem = {
      id: 'alb-1',
      itemType: 'album',
      title: 'Discovery',
      artist: 'Daft Punk',
      album: 'Discovery',
      coverUrl: null,
      releaseDate: '2001-03-12',
      status: 'in_library',
      requestStatus: null,
      albumDiscoveryId: 'alb-1',
      artistDiscoveryId: 'art-1',
    };
    const html = renderToStaticMarkup(
      <MusicCoverCard item={item} onOpenDetail={vi.fn()} onRequest={vi.fn()} />,
    );
    expect(html).toContain('Discovery');
    expect(html).toContain('Daft Punk');
    expect(html).toContain('In library');
  });

  it('renders BookCoverCard and BookDetailModal with Send to e-Reader action when no devices configured', () => {
    const book: BookItem = {
      id: 7,
      title: 'Dune',
      authors: ['Frank Herbert'],
      published: '1965-08-01',
      summary: 'A science fiction masterpiece.',
      categories: ['Sci-Fi'],
      hasCover: false,
      formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    };

    const savedCardWithToggleHtml = renderToStaticMarkup(
      <FeaturesProvider available={ALL_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          skipFetch
          initialSavedItems={[
            {
              kind: 'book',
              itemId: '7',
              title: 'Dune',
              authors: ['Frank Herbert'],
              coverUrl: null,
              savedAt: '2026-01-01T00:00:00.000Z',
            },
          ]}
        >
          <BookCoverCard book={book} onOpen={vi.fn()} />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );
    expect(savedCardWithToggleHtml).toContain('Dune');
    expect(savedCardWithToggleHtml).toContain('Frank Herbert');
    expect(savedCardWithToggleHtml).toContain('epub');
    expect(savedCardWithToggleHtml).not.toContain('data-led-state');
    expect(savedCardWithToggleHtml).not.toContain('data-art-zone="tools"');
    expect(savedCardWithToggleHtml).not.toContain('data-art-zone="menu"');

    const unsavedCardWithToggleHtml = renderToStaticMarkup(
      <FeaturesProvider available={ALL_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          skipFetch
          initialSavedItems={[]}
        >
          <BookCoverCard book={book} onOpen={vi.fn()} />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );
    expect(unsavedCardWithToggleHtml).toContain('Dune');
    expect(unsavedCardWithToggleHtml).not.toContain('data-art-zone="tools"');
    expect(unsavedCardWithToggleHtml).not.toContain('data-art-zone="menu"');

    const modalHtml = renderToStaticMarkup(
      <FeaturesProvider available={ALL_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          skipFetch
          initialSavedItems={[]}
          initialEreaders={{ smtpConfigured: true, devices: [] }}
        >
          <BookDetailModal book={book} onClose={vi.fn()} csrfToken="csrf-1" />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );
    expect(modalHtml).toContain('Dune');
    expect(modalHtml).toContain('Save');
    expect(modalHtml).toContain('Send to e-Reader');
    expect(modalHtml).not.toContain('Manage e-Readers');
    expect(modalHtml).toContain('EPUB');
  });

  it('renders BookRequestModal with cover, metadata badges, note input, and eBook/Audiobook actions', () => {
    const emptyHtml = renderToStaticMarkup(
      <BookRequestModal book={null} csrfToken="csrf-1" onClose={vi.fn()} />,
    );
    expect(emptyHtml).toBe('');

    const item: BookDiscoverItem = {
      id: 'hc-42',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      year: 2021,
      coverUrl: 'https://covers.example.com/phm.jpg',
      description: 'A lone astronaut wakes up with amnesia on a desperate mission.',
      rating: 4.8,
      isbn: '9780593135204',
      seriesName: 'Hail Mary',
      seriesPosition: 1,
      provider: 'hardcover',
    };

    const html = renderToStaticMarkup(
      <BookRequestModal book={item} csrfToken="csrf-1" onClose={vi.fn()} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Project Hail Mary');
    expect(html).toContain('Andy Weir');
    expect(html).toContain('Published 2021');
    expect(html).toContain('4.8');
    expect(html).toContain('Hail Mary #1');
    expect(html).toContain('Hardcover');
    expect(html).toContain('Request Note (Optional)');
    expect(html).toContain('name="book-request-note"');
    expect(html).toContain('Request eBook');
    expect(html).toContain('aria-label="More request options"');

    const olHtml = renderToStaticMarkup(
      <BookRequestModal
        book={{ ...item, provider: 'openlibrary', seriesName: null, seriesPosition: null, rating: null }}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );
    expect(olHtml).toContain('Open Library');
  });

  it('fetchBookDiscover fetches and validates GET /api/requests/books/discover', async () => {
    const payload = {
      configured: true,
      provider: 'hardcover' as const,
      canRequest: true,
      rows: [
        {
          key: 'trending',
          title: 'Trending books',
          items: [
            {
              id: 'hc-1',
              title: 'Dune',
              authors: ['Frank Herbert'],
              year: 1965,
              coverUrl: null,
              description: null,
              rating: 4.6,
              isbn: null,
              seriesName: 'Dune',
              seriesPosition: 1,
              provider: 'hardcover' as const,
            },
          ],
        },
      ],
    };

    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await fetchBookDiscover(mockFetch);
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/requests/books/discover',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(res.provider).toBe('hardcover');
    expect(res.rows[0]?.items[0]?.title).toBe('Dune');
  });

  it('renders AudiobookCoverCard and AudiobookDetailModal with metadata, download link, and Escape handler', () => {
    const emptyHtml = renderToStaticMarkup(
      <AudiobookDetailModal item={null} onClose={vi.fn()} />,
    );
    expect(emptyHtml).toBe('');

    const item: AudiobookItem = {
      id: 'ab-101',
      libraryId: 'lib-1',
      title: 'The Martian',
      subtitle: 'A Novel',
      authors: ['Andy Weir'],
      narrators: ['R.C. Bray'],
      seriesName: 'Mars #1',
      publishedYear: '2014',
      description: 'Stranded on Mars.',
      genres: ['Science Fiction', 'Survival'],
      durationSeconds: 39180,
      numChapters: 26,
      addedAt: '2026-01-10T00:00:00.000Z',
      coverUrl: '/api/audiobooks/ab-101/cover',
      downloadUrl: '/api/audiobooks/ab-101/download',
    };

    const cardHtml = renderToStaticMarkup(
      <AudiobookCoverCard item={item} onOpen={vi.fn()} />,
    );
    expect(cardHtml).toContain('AUDIOBOOK');
    expect(cardHtml).toContain('10h 53m');
    expect(cardHtml).toContain('The Martian');
    expect(cardHtml).toContain('Andy Weir');
    expect(cardHtml).toContain('Narrated by R.C. Bray');

    const modalHtml = renderToStaticMarkup(
      <AudiobookDetailModal item={item} onClose={vi.fn()} />,
    );
    expect(modalHtml).toContain('role="dialog"');
    expect(modalHtml).toContain('aria-modal="true"');
    expect(modalHtml).toContain('The Martian');
    expect(modalHtml).toContain('A Novel');
    expect(modalHtml).toContain('Andy Weir');
    expect(modalHtml).toContain('Narrated by ');
    expect(modalHtml).toContain('aria-label="Open R.C. Bray"');
    expect(modalHtml).toContain('R.C. Bray');
    expect(modalHtml).toContain('Mars #1');
    expect(modalHtml).toContain('10h 53m');
    expect(modalHtml).toContain('26 chapters');
    expect(modalHtml).toContain('Published 2014');
    expect(modalHtml).toContain('Science Fiction');
    expect(modalHtml).toContain('Stranded on Mars.');
    expect(modalHtml).toContain('href="/api/audiobooks/ab-101/download"');
    expect(modalHtml).toContain('<span>Download</span>');

    const onClose = vi.fn();
    const handler = createEscapeKeyHandler(onClose);
    handler({ key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    handler({ key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('fetchAudiobooks fetches and validates GET /api/audiobooks', async () => {
    const payload = {
      configured: true,
      total: 1,
      items: [
        {
          id: 'ab-1',
          libraryId: 'lib-1',
          title: 'Dune',
          subtitle: null,
          authors: ['Frank Herbert'],
          narrators: ['Scott Brick'],
          seriesName: null,
          publishedYear: '1965',
          description: null,
          genres: ['Sci-Fi'],
          durationSeconds: 75720,
          numChapters: 48,
          addedAt: null,
          coverUrl: '/api/audiobooks/ab-1/cover',
          downloadUrl: '/api/audiobooks/ab-1/download',
        },
      ],
    };

    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await fetchAudiobooks({ q: 'Dune', sort: 'title', limit: 16 }, mockFetch);
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/audiobooks?q=Dune&sort=title&limit=16',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(res.configured).toBe(true);
    expect(res.items[0]?.downloadUrl).toBe('/api/audiobooks/ab-1/download');
  });
});

describe('Cleaned-up service panels (zero duplicate sub-tabs)', () => {
  it('SeerrRequestsPanel omits Requests/Issues sub-tabs and renders Movies | TV toggle', () => {
    const html = renderToStaticMarkup(
      <SeerrRequestsPanel active={false} isAdmin={true} csrfToken="csrf-1" userId={1} />,
    );
    expect(html).toContain('Movies');
    expect(html).toContain('TV');
    expect(html).not.toContain('aria-label="Media request sections"');
    expect(html).not.toContain('Manage in Seerr');
  });

  it('TrackseerrRequestsPanel renders only Playlists and Concerts sub-tabs', () => {
    const html = renderToStaticMarkup(
      <TrackseerrRequestsPanel active={false} isAdmin={true} csrfToken="csrf-1" userId={1} />,
    );
    expect(html).not.toContain('>Discover<');
    expect(html).toContain('Playlists');
    expect(html).toContain('Concerts');
    expect(html).not.toContain('>Requests<');
    expect(html).not.toContain('>Account<');
  });

  it('MusicDetailModal includes Report Issue toggle when csrfToken is provided', () => {
    const detail: MusicDetailResponse = {
      kind: 'album',
      id: 'alb-1',
      title: 'Random Access Memories',
      artist: 'Daft Punk',
      coverUrl: null,
      releaseDate: '2013-05-17',
      status: 'in_library',
      tracks: [],
      albums: [],
    };
    const html = renderToStaticMarkup(
      <MusicDetailModal
        open={true}
        detail={detail}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onRequestDiscoveryItem={vi.fn()}
        onRequestCustom={vi.fn()}
      />,
    );
    expect(html).toContain('Random Access Memories');
    expect(html).toContain('Report issue');
  });

  it('MusicDetailModal offers Report Issue for artists again', () => {
    const detail: MusicDetailResponse = {
      kind: 'artist',
      id: 'art-1',
      title: 'Radiohead',
      artist: null,
      coverUrl: null,
      releaseDate: null,
      status: 'not_requested',
      tracks: [],
      albums: [],
    };
    const html = renderToStaticMarkup(
      <MusicDetailModal
        open={true}
        detail={detail}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onRequestDiscoveryItem={vi.fn()}
        onRequestCustom={vi.fn()}
      />,
    );
    expect(html).toContain('Report issue');
  });

  it('BooksView renders eBooks library views with uniform sizing and omits Audiobooks switcher, Request Books, and e-Readers', () => {
    const html = renderToStaticMarkup(
      <BooksView
        state={makeBooksState()}
        availableFeatures={ALL_FEATURES}
        isAdmin={true}
        csrfToken="csrf-1"
        userId={1}
      />,
    );
    expect(html).not.toContain('aria-label="Books section"');
    expect(html).not.toContain('Search audiobooks…');
    expect(html).not.toContain('Request books');
    expect(html).toContain('Search eBooks…');
    expect(html).toContain('h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs');
    expect(html).toContain('New');
    expect(html).toContain('Popular');
    expect(html).toContain('All books');
    expect(html).toContain('Saved');
    expect(html).toContain('My downloads');
    expect(html).not.toContain('e-Readers');
  });

  it('AudiobooksView renders audiobook search and sort tabs without BooksView controls', () => {
    const html = renderToStaticMarkup(
      <AudiobooksView
        availableFeatures={ALL_FEATURES}
        isAdmin={true}
        csrfToken="csrf-1"
        userId={1}
      />,
    );
    expect(html).toContain('Search audiobooks…');
    expect(html).toContain('aria-label="Audiobook sort"');
    expect(html).toContain('Newest');
    expect(html).toContain('Title');
    expect(html).toContain('Author');
    expect(html).not.toContain('aria-label="Books section"');
    expect(html).not.toContain('Search eBooks…');
    expect(html).not.toContain('Target e-reader device');
  });
});

describe('Cross-format ebook/audiobook requesting and Audiobooks Discover filter', () => {
  const sampleBook: BookItem = {
    id: 42,
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    published: '2021-05-04',
    summary: 'A lone astronaut must save Earth.',
    categories: ['Sci-Fi'],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  };

  const sampleAudiobook: AudiobookItem = {
    id: 'ab-42',
    libraryId: 'lib-1',
    title: 'Project Hail Mary',
    subtitle: null,
    authors: ['Andy Weir'],
    narrators: ['Ray Porter'],
    seriesName: null,
    publishedYear: '2021',
    description: 'A lone astronaut must save Earth.',
    genres: ['Sci-Fi'],
    durationSeconds: 58200,
    numChapters: 30,
    addedAt: '2026-01-10T00:00:00.000Z',
    coverUrl: '/api/audiobooks/ab-42/cover',
    downloadUrl: '/api/audiobooks/ab-42/download',
  };

  const sampleDiscoverBook: BookDiscoverItem = {
    id: 'hc-42',
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    year: 2021,
    coverUrl: null,
    description: 'A lone astronaut must save Earth.',
    rating: 4.8,
    isbn: '9780593135204',
    seriesName: null,
    seriesPosition: null,
    provider: 'hardcover',
  };

  it('BookDetailModal renders Request Audiobook when csrfToken is set and In Audiobook Library when owned', () => {
    const requestableHtml = renderToStaticMarkup(
      <BookDetailModal
        book={sampleBook}
        onClose={vi.fn()}
        csrfToken="csrf-1"
        hasAudiobook={false}
      />,
    );
    expect(requestableHtml).toContain('Request audiobook');
    expect(requestableHtml).not.toContain('In audiobook library');

    const ownedHtml = renderToStaticMarkup(
      <BookDetailModal
        book={sampleBook}
        onClose={vi.fn()}
        csrfToken="csrf-1"
        hasAudiobook={true}
      />,
    );
    expect(ownedHtml).not.toContain('In audiobook library');
    expect(ownedHtml).toContain('aria-label="Formats"');
    expect(ownedHtml).not.toContain('Request audiobook');
  });

  it('AudiobookDetailModal renders Request Ebook when csrfToken is set and In Ebook Library when owned', () => {
    const requestableHtml = renderToStaticMarkup(
      <AudiobookDetailModal
        item={sampleAudiobook}
        onClose={vi.fn()}
        csrfToken="csrf-1"
        hasEbook={false}
      />,
    );
    expect(requestableHtml).toContain('Request ebook');
    expect(requestableHtml).not.toContain('In ebook library');

    const ownedHtml = renderToStaticMarkup(
      <AudiobookDetailModal
        item={sampleAudiobook}
        onClose={vi.fn()}
        csrfToken="csrf-1"
        hasEbook={true}
      />,
    );
    expect(ownedHtml).not.toContain('In ebook library');
    expect(ownedHtml).toContain('aria-label="Formats"');
    expect(ownedHtml).not.toContain('Request ebook');
  });

  it('BookRequestModal renders independent library badges while keeping the missing format requestable', () => {
    const ebookOwnedHtml = renderToStaticMarkup(
      <BookRequestModal
        book={sampleDiscoverBook}
        csrfToken="csrf-1"
        hasEbook={true}
        hasAudiobook={false}
        onClose={vi.fn()}
      />,
    );
    expect(ebookOwnedHtml).toContain('In ebook library');
    expect(ebookOwnedHtml).toContain('Request audiobook');
    expect(ebookOwnedHtml).not.toContain('In audiobook library');
    expect(ebookOwnedHtml).not.toContain('Request eBook');

    const audiobookOwnedHtml = renderToStaticMarkup(
      <BookRequestModal
        book={sampleDiscoverBook}
        csrfToken="csrf-1"
        hasEbook={false}
        hasAudiobook={true}
        onClose={vi.fn()}
      />,
    );
    expect(audiobookOwnedHtml).toContain('In audiobook library');
    expect(audiobookOwnedHtml).toContain('Request eBook');
    expect(audiobookOwnedHtml).not.toContain('In ebook library');
    expect(audiobookOwnedHtml).not.toContain('Request audiobook');
  });

  it('DiscoverView renders Audiobooks filter tab and initialFilter="audiobooks" view', () => {
    const html = renderToStaticMarkup(
      <DiscoverView
        availableFeatures={ALL_FEATURES}
        active={false}
        isAdmin={true}
        csrfToken="csrf-1"
        userId={1}
        initialFilter="audiobooks"
        onNavigate={vi.fn()}
      />,
    );
    expect(html).toContain('>Audiobooks<');
    expect(html).toContain('Search audiobooks…');
    expect(html).toContain('Audiobookshelf and book discovery are not configured.');
  });

  it('DiscoverSearchResults supports audiobooks domainFilter with audiobook request priority', async () => {
    const searchState = await buildSearchState(
      createDefaultSearchRegistry({
        fetchMediaDiscoverFn: vi.fn().mockResolvedValue({ configured: false }),
        searchMusicUnifiedFn: vi.fn().mockResolvedValue({ configured: false }),
        fetchMusicLibraryAlbumsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
        fetchMusicLibraryArtistsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
        fetchBooksFn: vi.fn().mockResolvedValue({ configured: true, books: [sampleBook] }),
        fetchAudiobooksFn: vi.fn().mockResolvedValue({ configured: true, items: [sampleAudiobook] }),
        searchRequestableBooksFn: vi.fn().mockResolvedValue({
          results: [
            {
              externalId: 'req-42',
              title: 'Project Hail Mary',
              authors: ['Andy Weir'],
              publishYear: 2021,
              isbn: '9780593135204',
              coverUrl: null,
              provider: 'openlibrary',
              seriesName: null,
              seriesPosition: null,
              sourceUrl: null,
            },
          ],
        }),
      }),
      'hail mary',
    );
    const html = renderToStaticMarkup(
      <DiscoverSearchResults
        query="hail mary"
        search={searchState}
        domainFilter="audiobooks"
        onChangeDomainFilter={vi.fn()}
        onClearSearch={vi.fn()}
        scrollContainerRef={{ current: null }}
        onOpenSeerrDetail={vi.fn()}
        onOpenMusicDetail={vi.fn()}
        onRequestMusicItem={vi.fn().mockResolvedValue(undefined)}
        musicRequestingId={null}
        onOpenLibraryBook={vi.fn()}
        onOpenAudiobook={vi.fn()}
        onRequestBook={vi.fn().mockResolvedValue(undefined)}
        requestingBookId={null}
        requestedBookIds={new Set<string>()}
        bookRequestError={null}
        canRequest={true}
      />,
    );
    expect(html).toContain('Audiobooks (2)');
    expect(html).toContain('In your audiobook library');
    expect(html).toContain('Request audiobooks');
    expect(html).toContain('Request audiobook');
    expect(html).not.toContain('In book library');
  });
});

describe('Unified hybrid issues UI', () => {
  const sampleBook: BookItem = {
    id: 99,
    title: 'Children of Time',
    authors: ['Adrian Tchaikovsky'],
    published: '2015-06-04',
    summary: 'Humanity seeks a new home among the stars.',
    categories: ['Sci-Fi'],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  };

  const sampleAudiobook: AudiobookItem = {
    id: 'ab-99',
    libraryId: 'lib-1',
    title: 'Children of Time',
    subtitle: null,
    authors: ['Adrian Tchaikovsky'],
    narrators: ['Mel Hudson'],
    seriesName: 'Children of Time #1',
    publishedYear: '2015',
    description: 'Humanity seeks a new home among the stars.',
    genres: ['Sci-Fi'],
    durationSeconds: 58900,
    numChapters: 24,
    addedAt: '2026-01-10T00:00:00.000Z',
    coverUrl: '/api/audiobooks/ab-99/cover',
    downloadUrl: '/api/audiobooks/ab-99/download',
  };

  it('ReportIssueModal renders accessible issue-type select and message textarea when open', () => {
    const closedHtml = renderToStaticMarkup(
      <ReportIssueModal
        open={false}
        descriptor={buildBookReport('book', '99', 'Children of Time', 'Adrian Tchaikovsky')}
        providers={ISSUE_PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );
    expect(closedHtml).toBe('');

    const bookHtml = renderToStaticMarkup(
      <ReportIssueModal
        open={true}
        descriptor={buildBookReport('book', '99', 'Children of Time', 'Adrian Tchaikovsky')}
        providers={ISSUE_PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );
    expect(bookHtml).toContain('role="dialog"');
    expect(bookHtml).toContain('aria-modal="true"');
    expect(bookHtml).toContain('Children of Time');
    expect(bookHtml).toContain('Adrian Tchaikovsky');
    expect(bookHtml).toContain('<label for=');
    expect(bookHtml).toContain('<select');
    expect(bookHtml).toContain('name="issueType"');
    expect(bookHtml).toContain('value="corrupt_file"');
    expect(bookHtml).toContain('value="wrong_book"');
    expect(bookHtml).toContain('value="missing_chapters"');
    expect(bookHtml).toContain('value="audio_quality"');
    expect(bookHtml).toContain('<textarea');
    expect(bookHtml).toContain('name="issueMessage"');
    expect(bookHtml).toContain('minLength="3"');

    const musicHtml = renderToStaticMarkup(
      <ReportIssueModal
        open={true}
        descriptor={buildMusicReport('album', 'alb-7', 'Discovery', 'Daft Punk')}
        providers={ISSUE_PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );
    expect(musicHtml).toContain('value="missing_tracks"');
    expect(musicHtml).toContain('value="wrong_release"');
    expect(musicHtml).toContain('value="audio_quality"');
    expect(musicHtml).toContain('value="corrupted_file"');
  });

  it('hides every Report Issue entry point while the issues feature is off', () => {
    const off = new Set<string>(['music', 'movies_tv']);
    const wrap = (node: JSX.Element): string =>
      renderToStaticMarkup(<FeaturesProvider available={off}>{node}</FeaturesProvider>);
    expect(wrap(<BookDetailModal book={sampleBook} onClose={vi.fn()} csrfToken="csrf-1" />)).not.toContain(
      'Report issue',
    );
    expect(
      wrap(<AudiobookDetailModal item={sampleAudiobook} onClose={vi.fn()} csrfToken="csrf-1" />),
    ).not.toContain('Report issue');
    const withIssues = new Set<string>(['issues']);
    expect(
      renderToStaticMarkup(
        <FeaturesProvider available={withIssues}>
          <BookDetailModal book={sampleBook} onClose={vi.fn()} csrfToken="csrf-1" />
        </FeaturesProvider>,
      ),
    ).toContain('Report issue');
  });

  it('hides the music Report Issue block while the issues feature is off', () => {
    const detail: MusicDetailResponse = {
      kind: 'artist',
      id: 'art-1',
      title: 'Radiohead',
      artist: null,
      coverUrl: null,
      releaseDate: null,
      status: 'not_requested',
      tracks: [],
      albums: [],
    };
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set<string>(['music'])}>
        <MusicDetailModal
          open={true}
          detail={detail}
          loading={false}
          error={null}
          requestingId={null}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onOpenAlbum={vi.fn()}
          onRequestDiscoveryItem={vi.fn()}
          onRequestCustom={vi.fn()}
        />
      </FeaturesProvider>,
    );
    expect(html).toContain('Radiohead');
    expect(html).not.toContain('Report issue');
  });

  it('BooksView is ebooks-only and never renders the legacy Books section switcher', () => {
    const html = renderToStaticMarkup(
      <BooksView
        state={makeBooksState()}
        availableFeatures={new Set(['books', 'audiobooks'])}
        csrfToken="csrf-1"
        userId={1}
      />,
    );
    expect(html).not.toContain('aria-label="Books section"');
    expect(html).toContain('Search eBooks…');
    expect(html).not.toContain('Search audiobooks…');
  });

  it('BookDetailModal offers sending to an e-reader only with the ereader_delivery feature', () => {
    const sendableBook: BookItem = {
      id: 7,
      title: 'Sendable',
      authors: ['A'],
      published: null,
      summary: '',
      categories: [],
      hasCover: false,
      formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    };
    const render = (features: readonly string[]): string =>
      renderToStaticMarkup(
        <FeaturesProvider available={new Set(features)}>
          <TitleActionsProvider
            csrfToken="csrf-1"
            userId={1}
            isAdmin={false}
            navigate={vi.fn()}
            skipFetch
            initialEreaders={{
              smtpConfigured: true,
              devices: [
                { id: 1, label: 'Kindle', email: 'k@example.com', isDefault: true, createdAt: '2026-01-01T00:00:00Z' },
                { id: 2, label: 'Kobo', email: 'o@example.com', isDefault: false, createdAt: '2026-01-01T00:00:00Z' },
              ],
            }}
          >
            <BookDetailModal book={sendableBook} onClose={vi.fn()} csrfToken="csrf-1" />
          </TitleActionsProvider>
        </FeaturesProvider>,
      );
    const withDelivery = render(['books', 'ereader_delivery']);
    expect(withDelivery).toContain('Save book');
    expect(withDelivery).toContain('Send to e-Reader');
    expect(withDelivery).not.toContain('Kindle (Default)');
    expect(withDelivery).not.toContain('aria-haspopup="menu"');
    const without = render(['books']);
    expect(without).toContain('Sendable');
    expect(without).not.toContain('Kindle (Default)');
    expect(without).not.toContain('Send to e-Reader');
  });

  it('BookDetailModal and AudiobookDetailModal include Report Issue only when csrfToken is provided', () => {
    const bookWithCsrf = renderToStaticMarkup(
      <BookDetailModal book={sampleBook} onClose={vi.fn()} csrfToken="csrf-1" />,
    );
    expect(bookWithCsrf).toContain('Report issue');

    const bookWithoutCsrf = renderToStaticMarkup(
      <BookDetailModal book={sampleBook} onClose={vi.fn()} csrfToken={null} />,
    );
    expect(bookWithoutCsrf).not.toContain('Report issue');

    const audioWithCsrf = renderToStaticMarkup(
      <AudiobookDetailModal item={sampleAudiobook} onClose={vi.fn()} csrfToken="csrf-1" />,
    );
    expect(audioWithCsrf).toContain('Report issue');

    const audioWithoutCsrf = renderToStaticMarkup(
      <AudiobookDetailModal item={sampleAudiobook} onClose={vi.fn()} csrfToken={null} />,
    );
    expect(audioWithoutCsrf).not.toContain('Report issue');
  });

  it('IssuesView renders only the All chip until providers load (chips come from the server)', () => {
    const html = renderToStaticMarkup(
      <IssuesView active={false} csrfToken="csrf-1" userId={1} isAdmin={true} />,
    );
    expect(html).toContain('<span>All</span></button>');
    expect(html).not.toContain('Books &amp; Audio');
    expect(html).not.toContain('Movies &amp; TV');
    expect(html).not.toContain('Report Music Issue');
    expect(html).toContain('Report an issue from any title');
    // Signed in with issues available: the toolbar offers the entry point too.
    expect(html).toContain('aria-label="Report an issue"');
  });

  it('local media issue API helpers call expected endpoints with CSRF headers and validate payloads', async () => {
    const issueRecord = {
      id: 12,
      userId: 1,
      username: 'alice',
      domain: 'book' as const,
      mediaId: '99',
      title: 'Children of Time',
      author: 'Adrian Tchaikovsky',
      issueType: 'corrupt_file' as const,
      message: 'EPUB fails to open at chapter 3',
      status: 'open' as const,
      adminNote: null,
      createdAt: '2026-04-01T10:00:00.000Z',
      updatedAt: '2026-04-01T10:00:00.000Z',
    };

    const getFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ issues: [issueRecord] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const listRes = await fetchLocalMediaIssues(getFetch);
    expect(getFetch).toHaveBeenCalledWith(
      '/api/requests/books/issues',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(listRes.issues[0]?.title).toBe('Children of Time');

    const postFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ issue: issueRecord }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const created = await createLocalMediaIssue(
      {
        domain: 'book',
        mediaId: '99',
        title: 'Children of Time',
        author: 'Adrian Tchaikovsky',
        issueType: 'corrupt_file',
        message: 'EPUB fails to open at chapter 3',
      },
      'csrf-token-123',
      postFetch,
    );
    expect(postFetch).toHaveBeenCalledWith(
      '/api/requests/books/issues',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-token-123' }),
      }),
    );
    expect(created.id).toBe(12);

    const patchFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ issue: { ...issueRecord, status: 'resolved' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const updated = await updateLocalMediaIssue(
      12,
      { status: 'resolved' },
      'csrf-token-123',
      patchFetch,
    );
    expect(patchFetch).toHaveBeenCalledWith(
      '/api/admin/requests/books/issues/12',
      expect.objectContaining({
        method: 'PATCH',
        headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-token-123' }),
      }),
    );
    expect(updated.status).toBe('resolved');
  });
});

describe('My Requests row', () => {
  it('renders status chip and cancel tool for a pending Seerr item', () => {
    const item: UnifiedRequestItem = {
      key: 'seerr-1',
      domain: 'media',
      domainLabel: 'Movie',
      title: 'Alien',
      subtitle: '1979',
      coverUrl: null,
      status: 'pending',
      createdAt: '2026-01-02T00:00:00Z',
      sortTime: 1,
      canCancel: true,
      onCancel: async () => undefined,
      issueTarget: null,
      groupId: null,
      groupKind: null,
      groupLabel: null,
    };
    const html = renderToStaticMarkup(
      <RequestListRow item={item} canReport={false} cancelling={false} />,
    );
    expect(html).toContain('Pending');
    expect(html).toContain('aria-label="Cancel"');
    expect(html.indexOf('Pending')).toBeLessThan(html.indexOf('aria-label="Cancel"'));
    expect(html).not.toContain('Report issue');
  });
});

describe('My Requests group row', () => {
  const member = (n: number, status: UnifiedRequestItem['status']): UnifiedRequestItem => ({
    key: `music-${n}`,
    domain: 'music',
    domainLabel: 'Music',
    title: `Track ${n}`,
    subtitle: 'Artist',
    coverUrl: null,
    status,
    createdAt: '2026-01-02T00:00:00Z',
    sortTime: 10 - n,
    canCancel: status === 'pending',
    onCancel: async () => undefined,
    issueTarget: null,
    groupId: 'playlist:pl1',
    groupKind: 'playlist',
    groupLabel: 'Road Trip',
  });
  const group = {
    id: 'playlist:pl1',
    kind: 'playlist',
    label: 'Road Trip',
    items: [member(1, 'available'), member(2, 'available'), member(3, 'pending')],
  };
  const render = (expanded: boolean): string =>
    renderToStaticMarkup(
      <RequestGroupRow
        group={group}
        expanded={expanded}
        canReport={false}
        cancellingKey={null}
        bulkCancelling={false}
        onToggle={vi.fn()}
        onCancelPending={vi.fn()}
      />,
    );

  it('renders a collapsed group with aggregate summary and toggle', () => {
    const html = render(false);
    expect(html).toContain('Road Trip');
    expect(html).toContain('Playlist');
    expect(html).toContain('2 of 3 available');
    expect(html).toContain('Partially available');
    expect(html).toContain('aria-label="Show 3"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Cancel pending"');
    expect(html).not.toContain('Track 1');
  });

  it('renders member rows when expanded', () => {
    const html = render(true);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Track 1');
    expect(html).toContain('Track 2');
    expect(html).toContain('Track 3');
  });
});

const ISSUE_PROVIDERS: readonly IssueProviderInfo[] = [
  {
    id: 'books',
    label: 'Books & Audio',
    domain: 'books',
    capabilities: { create: true, threads: false, comment: false, setStatus: true, unread: false },
    issueTypes: ['corrupt_file', 'wrong_book', 'missing_chapters', 'audio_quality', 'metadata', 'other'].map((id) => ({ id, label: id })),
    detailFields: [],
    maxMessageLength: 2000,
  },
  {
    id: 'trackseerr',
    label: 'Music',
    domain: 'music',
    capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: true },
    issueTypes: ['missing_tracks', 'wrong_release', 'audio_quality', 'corrupted_file'].map((id) => ({ id, label: id })),
    detailFields: [],
    maxMessageLength: 2000,
  },
];

describe('ReportIssueModal detail fields', () => {
  const providers: readonly IssueProviderInfo[] = [
    {
      id: 'seerr',
      label: 'Movies & TV',
      domain: 'media',
      capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
      issueTypes: [{ id: 'video', label: 'Video' }],
      detailFields: [{ key: 'problemSeason', label: 'Season (optional)', type: 'number', appliesTo: ['tv'], min: 0 }],
      maxMessageLength: 500,
    },
    {
      id: 'fakeflix',
      label: 'Fakeflix',
      domain: 'streaming',
      capabilities: { create: true, threads: false, comment: false, setStatus: false, unread: false },
      issueTypes: [{ id: 'buffering', label: 'Buffering' }],
      detailFields: [{ key: 'device', label: 'Device name', type: 'text' }],
      maxMessageLength: 120,
    },
  ];
  const render = (descriptor: ReportIssueDescriptor): string =>
    renderToStaticMarkup(
      <ReportIssueModal open descriptor={descriptor} providers={providers} csrfToken="c" onClose={vi.fn()} />,
    );

  it('renders provider fields only for matching target kinds', () => {
    const tv = render({ provider: 'seerr', target: { kind: 'tv', id: '1', title: 'Show' } });
    expect(tv).toContain('Season (optional)');
    expect(tv).toContain('name="problemSeason"');
    expect(tv).toContain('type="number"');
    const movie = render({ provider: 'seerr', target: { kind: 'movie', id: '1', title: 'Film' } });
    expect(movie).not.toContain('problemSeason');
  });

  it('applies the provider message limit to the textarea and counter', () => {
    const html = render({ provider: 'fakeflix', target: { kind: 'episode', id: '1', title: 'Pilot' } });
    expect(html).toContain('maxLength="120"');
    expect(html).toContain('0/120');
    const seerr = render({ provider: 'seerr', target: { kind: 'tv', id: '1', title: 'Show' } });
    expect(seerr).toContain('maxLength="500"');
  });

  it('renders a fakeflix text field with no core edits', () => {
    const html = render({ provider: 'fakeflix', target: { kind: 'episode', id: '1', title: 'Pilot' } });
    expect(html).toContain('Device name');
    expect(html).toContain('name="device"');
    expect(html).toContain('type="text"');
  });

  it('renders season and episode pickers when structure is provided, and falls back when missing', () => {
    const pickerProviders: readonly IssueProviderInfo[] = [
      {
        id: 'seerr',
        label: 'Movies & TV',
        domain: 'media',
        capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
        issueTypes: [{ id: 'video', label: 'Video' }],
        detailFields: [
          { key: 'problemSeason', label: 'Season', type: 'season', appliesTo: ['tv'], min: 0 },
          {
            key: 'problemEpisode',
            label: 'Episode',
            type: 'episode',
            appliesTo: ['tv'],
            dependsOn: 'problemSeason',
            min: 0,
          },
        ],
        maxMessageLength: 500,
      },
    ];
    const renderPicker = (descriptor: ReportIssueDescriptor): string =>
      renderToStaticMarkup(
        <ReportIssueModal open descriptor={descriptor} providers={pickerProviders} csrfToken="c" onClose={vi.fn()} />,
      );

    const withStructure = renderPicker({
      provider: 'seerr',
      target: { kind: 'tv', id: '1', title: 'Severance' },
      structure: {
        seasons: [
          { number: 0, episodeCount: 0 },
          { number: 1, episodeCount: 9 },
          { number: 2, episodeCount: 10 },
        ],
      },
    });
    expect(withStructure).toContain('>Whole series</option>');
    expect(withStructure).not.toContain('Specials');
    expect(withStructure).toContain('<option value="1">Season 1</option>');
    expect(withStructure).toContain('<option value="2">Season 2</option>');
    expect(withStructure).toContain('>All episodes</option>');
    expect(withStructure).toMatch(/<select[^>]*name="problemEpisode"[^>]*disabled=""/);

    const withSpecials = renderPicker({
      provider: 'seerr',
      target: { kind: 'tv', id: '1', title: 'Doctor Who' },
      structure: { seasons: [{ number: 0, episodeCount: 5 }, { number: 1, episodeCount: 13 }] },
    });
    expect(withSpecials).toContain('<option value="0">Specials</option>');

    const withoutEpisodeCounts = renderPicker({
      provider: 'seerr',
      target: { kind: 'tv', id: '1', title: 'Severance' },
      structure: { seasons: [{ number: 1 }, { number: 2 }] },
    });
    expect(withoutEpisodeCounts).toContain('>Whole series</option>');
    expect(withoutEpisodeCounts).toContain('name="problemEpisode"');
    expect(withoutEpisodeCounts).toContain('type="number"');

    const withoutStructure = renderPicker({
      provider: 'seerr',
      target: { kind: 'tv', id: '1', title: 'Severance' },
    });
    expect(withoutStructure).not.toContain('Whole series');
    expect(withoutStructure).toContain('name="problemSeason"');
    expect(withoutStructure).toContain('type="number"');
  });

  it('episodeOptions returns 1..episodeCount for known seasons and [] otherwise', () => {
    const structure = {
      seasons: [
        { number: 1, episodeCount: 3 },
        { number: 2 },
      ],
    };
    expect(episodeOptions(structure, 1)).toEqual([1, 2, 3]);
    expect(episodeOptions(structure, 2)).toEqual([]);
    expect(episodeOptions(structure, 99)).toEqual([]);
    expect(episodeOptions(structure, null)).toEqual([]);
    expect(episodeOptions(undefined, 1)).toEqual([]);
  });
});

describe('Issues and book request rows', () => {
  const issue: IssueSummary = {
    provider: 'books',
    id: '7',
    title: 'Dune',
    issueType: 'wrong_file',
    status: 'open',
    message: 'Bad file',
    reportedBy: null,
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: null,
    commentCount: null,
    unread: null,
    target: { kind: 'book', id: '1' },
  };
  const booksProvider: IssueProviderInfo = {
    id: 'books',
    label: 'Books & Audio',
    domain: 'books',
    capabilities: { create: true, threads: false, comment: false, setStatus: true, unread: false },
    issueTypes: [],
    detailFields: [],
    maxMessageLength: 2000,
  };

  it('renders issue status chip before the resolve tool', () => {
    const html = renderToStaticMarkup(
      <IssueListRow issue={issue} provider={booksProvider} isAdmin canToggle isUpdating={false} onToggle={vi.fn()} expanded={false} onToggleThread={vi.fn()} csrfToken="t" onThreadStatusChange={vi.fn()} />,
    );
    expect(html).toContain('Open');
    expect(html).toContain('aria-label="Resolve"');
    expect(html.indexOf('Open')).toBeLessThan(html.indexOf('aria-label="Resolve"'));
  });

  it('shows the author subtitle and admin note when present', () => {
    const html = renderToStaticMarkup(
      <IssueListRow issue={{ ...issue, subtitle: 'Frank Herbert', adminNote: 'Re-ripping tonight' }} provider={booksProvider} isAdmin={false} canToggle={false} isUpdating={false} onToggle={vi.fn()} expanded={false} onToggleThread={vi.fn()} csrfToken="t" onThreadStatusChange={vi.fn()} />,
    );
    expect(html).toContain('Frank Herbert');
    expect(html).toContain('Admin note');
    expect(html).toContain('Re-ripping tonight');
    const bare = renderToStaticMarkup(
      <IssueListRow issue={issue} provider={booksProvider} isAdmin={false} canToggle={false} isUpdating={false} onToggle={vi.fn()} expanded={false} onToggleThread={vi.fn()} csrfToken="t" onThreadStatusChange={vi.fn()} />,
    );
    expect(bare).not.toContain('Admin note');
  });

  it('hides issue tools for non-admins', () => {
    const html = renderToStaticMarkup(
      <IssueListRow issue={issue} provider={booksProvider} isAdmin={false} canToggle isUpdating={false} onToggle={vi.fn()} expanded={false} onToggleThread={vi.fn()} csrfToken="t" onThreadStatusChange={vi.fn()} />,
    );
    expect(html).not.toContain('aria-label="Resolve"');
  });
});

describe('More in this series row in detail modals', () => {
  const dune1: BookItem = {
    id: 101,
    title: 'Dune',
    authors: ['Frank Herbert'],
    summary: 'Desert planet Arrakis.',
    published: '1965-08-01',
    categories: ['Sci-Fi'],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    seriesName: 'Dune Chronicles',
  };
  const dune2: BookItem = {
    ...dune1,
    id: 102,
    title: 'Dune Messiah',
  };
  const dune3: BookItem = {
    ...dune1,
    id: 103,
    title: 'Children of Dune',
  };

  const audio1: AudiobookItem = {
    id: 'ab-101',
    libraryId: 'lib-1',
    title: 'Leviathan Wakes',
    subtitle: null,
    authors: ['James S. A. Corey'],
    narrators: ['Jefferson Mays'],
    seriesName: 'The Expanse #1',
    publishedYear: '2011',
    description: 'Humanity has colonized the solar system.',
    genres: ['Sci-Fi'],
    durationSeconds: 72000,
    numChapters: 55,
    addedAt: '2026-04-01T12:00:00.000Z',
    coverUrl: 'https://example.com/lw.jpg',
    downloadUrl: '/api/audiobooks/ab-101/download',
  };
  const audio2: AudiobookItem = {
    ...audio1,
    id: 'ab-102',
    title: "Caliban's War",
    seriesName: 'The Expanse #2',
    downloadUrl: '/api/audiobooks/ab-102/download',
  };

  it('BookDetailModal renders More in this series with sibling cards and excludes the current book', () => {
    const html = renderToStaticMarkup(
      <BookDetailModal
        book={dune1}
        onClose={vi.fn()}
        seriesTitle="Dune Chronicles"
        seriesBooks={[dune1, dune2, dune3]}
        onOpenSeriesBook={vi.fn()}
      />,
    );
    expect(html).toContain('More in this series');
    expect(html).toContain('Dune Chronicles');
    expect(html).toContain('aria-label="More in Dune Chronicles"');
    expect(html).toContain('Dune Messiah');
    expect(html).toContain('Children of Dune');
    // Current book should not be duplicated as a cover card inside the series section.
    const seriesSection = html.slice(html.indexOf('More in this series'));
    expect(seriesSection).not.toContain('Cover for Dune"');
    expect(seriesSection).toContain('Dune Messiah');
    expect(seriesSection).toContain('Children of Dune');
  });

  it('BookDetailModal omits More in this series when seriesBooks is empty, undefined, or self-only', () => {
    const withoutSeries = renderToStaticMarkup(
      <BookDetailModal book={dune1} onClose={vi.fn()} />,
    );
    expect(withoutSeries).not.toContain('More in this series');

    const emptySeries = renderToStaticMarkup(
      <BookDetailModal book={dune1} onClose={vi.fn()} seriesTitle="Dune Chronicles" seriesBooks={[]} />,
    );
    expect(emptySeries).not.toContain('More in this series');

    const selfOnly = renderToStaticMarkup(
      <BookDetailModal book={dune1} onClose={vi.fn()} seriesTitle="Dune Chronicles" seriesBooks={[dune1]} />,
    );
    expect(selfOnly).not.toContain('More in this series');
  });

  it('AudiobookDetailModal renders More in this series with sibling cards and excludes the current item', () => {
    const html = renderToStaticMarkup(
      <AudiobookDetailModal
        item={audio1}
        onClose={vi.fn()}
        seriesTitle="The Expanse"
        seriesItems={[audio1, audio2]}
        onOpenSeriesItem={vi.fn()}
      />,
    );
    expect(html).toContain('More in this series');
    expect(html).toContain('aria-label="More in The Expanse"');
    expect(html).toContain('Caliban&#x27;s War');
    const seriesSection = html.slice(html.indexOf('More in this series'));
    expect(seriesSection).not.toContain('Leviathan Wakes');
  });

  it('AudiobookDetailModal omits More in this series when seriesItems is empty, undefined, or self-only', () => {
    const withoutSeries = renderToStaticMarkup(
      <AudiobookDetailModal item={audio1} onClose={vi.fn()} />,
    );
    expect(withoutSeries).not.toContain('More in this series');

    const selfOnly = renderToStaticMarkup(
      <AudiobookDetailModal item={audio1} onClose={vi.fn()} seriesTitle="The Expanse" seriesItems={[audio1]} />,
    );
    expect(selfOnly).not.toContain('More in this series');
  });

  it('BookDetailModal orders More in this series by seriesPosition ascending with null/undefined last', () => {
    const pos2: BookItem = { ...dune2, id: 202, title: 'Dune Messiah', seriesPosition: 2 };
    const pos3: BookItem = { ...dune3, id: 203, title: 'Children of Dune', seriesPosition: 3 };
    const posNull: BookItem = { ...dune1, id: 204, title: 'God Emperor of Dune', seriesPosition: null };
    const posUndef: BookItem = { ...dune1, id: 205, title: 'Heretics of Dune' };

    const html = renderToStaticMarkup(
      <BookDetailModal
        book={{ ...dune1, seriesPosition: 1 }}
        onClose={vi.fn()}
        seriesTitle="Dune Chronicles"
        seriesBooks={[posNull, pos3, posUndef, pos2]}
        onOpenSeriesBook={vi.fn()}
      />,
    );
    const seriesSection = html.slice(html.indexOf('More in this series'));
    const idx2 = seriesSection.indexOf('Dune Messiah');
    const idx3 = seriesSection.indexOf('Children of Dune');
    const idxNull = seriesSection.indexOf('God Emperor of Dune');
    const idxUndef = seriesSection.indexOf('Heretics of Dune');
    expect(idx2).toBeGreaterThan(-1);
    expect(idx2).toBeLessThan(idx3);
    expect(idx3).toBeLessThan(idxNull);
    expect(idxNull).toBeLessThan(idxUndef);
  });

  it('BookDetailModal renders More by {author}, omits current book and series duplicates, and hides when empty', () => {
    const otherBook: BookItem = {
      ...dune1,
      id: 301,
      title: 'The Dosadi Experiment',
      seriesName: null,
      seriesPosition: null,
    };
    const html = renderToStaticMarkup(
      <BookDetailModal
        book={dune1}
        onClose={vi.fn()}
        seriesTitle="Dune Chronicles"
        seriesBooks={[dune2]}
        similarBooks={[dune1, dune2, otherBook]}
        onOpenSimilarBook={vi.fn()}
      />,
    );
    expect(html).toContain('More by Frank Herbert');
    expect(html).toContain('<section aria-label="More by Frank Herbert"');
    const authorSection = html.slice(html.indexOf('<section aria-label="More by Frank Herbert"'));
    expect(authorSection).toContain('The Dosadi Experiment');
    expect(authorSection).not.toContain('Cover for Dune"');
    expect(authorSection).not.toContain('Dune Messiah');

    const emptySimilar = renderToStaticMarkup(
      <BookDetailModal book={dune1} onClose={vi.fn()} similarBooks={[]} />,
    );
    expect(emptySimilar).not.toContain('<section aria-label="More by Frank Herbert"');

    const selfAndSeriesOnly = renderToStaticMarkup(
      <BookDetailModal
        book={dune1}
        onClose={vi.fn()}
        seriesTitle="Dune Chronicles"
        seriesBooks={[dune2]}
        similarBooks={[dune1, dune2]}
      />,
    );
    expect(selfAndSeriesOnly).not.toContain('<section aria-label="More by Frank Herbert"');
  });

  it('AudiobookDetailModal orders More in this series by numeric position and renders More by {author}', () => {
    const audio10: AudiobookItem = {
      ...audio1,
      id: 'ab-110',
      title: 'Persepolis Rising',
      seriesName: 'The Expanse #10',
    };
    const audioUnnumbered: AudiobookItem = {
      ...audio1,
      id: 'ab-111',
      title: 'The Expanse Companion',
      seriesName: 'The Expanse',
    };
    const otherByAuthor: AudiobookItem = {
      ...audio1,
      id: 'ab-201',
      title: 'The Mercy of Gods',
      seriesName: null,
    };

    const html = renderToStaticMarkup(
      <AudiobookDetailModal
        item={audio1}
        onClose={vi.fn()}
        seriesTitle="The Expanse"
        seriesItems={[audioUnnumbered, audio10, audio2]}
        similarItems={[audio1, audio2, otherByAuthor]}
        onOpenSeriesItem={vi.fn()}
        onOpenSimilarItem={vi.fn()}
      />,
    );

    const seriesStart = html.indexOf('<section aria-label="More in The Expanse"');
    const authorStart = html.indexOf('<section aria-label="More by James S. A. Corey"');
    expect(seriesStart).toBeGreaterThan(-1);
    expect(authorStart).toBeGreaterThan(seriesStart);

    const seriesSection = html.slice(seriesStart, authorStart);
    const idx2 = seriesSection.indexOf('Caliban&#x27;s War');
    const idx10 = seriesSection.indexOf('Persepolis Rising');
    const idxUnnum = seriesSection.indexOf('The Expanse Companion');
    expect(idx2).toBeGreaterThan(-1);
    expect(idx2).toBeLessThan(idx10);
    expect(idx10).toBeLessThan(idxUnnum);

    const authorSection = html.slice(authorStart);
    expect(authorSection).toContain('The Mercy of Gods');
    expect(authorSection).not.toContain('Leviathan Wakes');
    expect(authorSection).not.toContain('Caliban&#x27;s War');

    const noSimilar = renderToStaticMarkup(
      <AudiobookDetailModal item={audio1} onClose={vi.fn()} similarItems={[audio1]} />,
    );
    expect(noSimilar).not.toContain('<section aria-label="More by James S. A. Corey"');
  });

  it('uses thumbnail book covers on cards/rails and full covers in BookDetailModal', () => {
    const book: BookItem = {
      id: 42,
      title: 'Dune',
      authors: ['Frank Herbert'],
      published: '1965-08-01',
      summary: 'Arrakis.',
      categories: ['Sci-Fi'],
      hasCover: true,
      formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    };
    const sibling: BookItem = { ...book, id: 43, title: 'Dune Messiah' };

    const lazyCard = renderToStaticMarkup(<BookCoverCard book={book} onOpen={vi.fn()} />);
    expect(lazyCard).toContain('src="/api/books/42/cover?size=thumb"');
    expect(lazyCard).toContain('loading="lazy"');
    expect(lazyCard).toContain('decoding="async"');
    expect(lazyCard).not.toContain('fetchpriority="high"');

    const eagerCard = renderToStaticMarkup(<BookCoverCard book={book} priority onOpen={vi.fn()} />);
    expect(eagerCard).toContain('src="/api/books/42/cover?size=thumb"');
    expect(eagerCard).toContain('loading="eager"');
    expect(eagerCard).toContain('fetchpriority="high"');

    const modalHtml = renderToStaticMarkup(
      <BookDetailModal book={book} seriesBooks={[sibling]} onClose={vi.fn()} />,
    );
    expect(modalHtml).toContain('src="/api/books/42/cover"');
    expect(modalHtml).toContain('src="/api/books/43/cover?size=thumb"');

    const discoverLocal = renderToStaticMarkup(
      <DiscoverBookPosterCard
        book={{
          id: 'cw-42',
          title: 'Dune',
          authors: ['Frank Herbert'],
          year: 1965,
          coverUrl: '/api/books/42/cover',
          rating: null,
          description: '',
          isbn: null,
          seriesName: null,
          seriesPosition: null,
          provider: 'hardcover',
        }}
        priority
        onOpen={vi.fn()}
      />,
    );
    expect(discoverLocal).toContain('src="/api/books/42/cover?size=thumb"');
    expect(discoverLocal).toContain('loading="eager"');
    expect(discoverLocal).toContain('fetchpriority="high"');
    expect(discoverLocal).toContain('decoding="async"');
  });

  it('clicking a saved book card calls fetchLibraryItem("calibre-web", "<id>") and opens the detail', async () => {
    const setSelectedBook = vi.fn();
    const onErrorToast = vi.fn();
    const latestReqIdRef = { current: 0 };
    const fetchItem = vi.fn().mockResolvedValue({
      format: 'ebook',
      item: {
        id: 77,
        title: 'Hyperion',
        authors: ['Dan Simmons'],
        summary: null,
        published: '1989',
        categories: [],
        hasCover: true,
        formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
      },
    });

    const onOpen = vi.fn((bookId: number) => {
      void openSavedLibraryItem({
        target: { sourceId: 'calibre-web', format: 'ebook', onOpen: setSelectedBook },
        externalId: String(bookId),
        latestReqIdRef,
        errorMessage: 'Could not open this book.',
        logTag: '[BooksView]',
        onErrorToast,
        fetchItem,
      });
    });

    const html = renderToStaticMarkup(
      <SavedBooksGrid
        bookmarks={[
          {
            bookId: 77,
            title: 'Hyperion',
            authors: ['Dan Simmons'],
            hasCover: true,
            formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ]}
        onDownloadClick={vi.fn()}
        onOpen={onOpen}
      />,
    );

    expect(html).toContain('<button type="button"');
    expect(html).toContain('aria-label="Hyperion"');

    onOpen(77);
    await vi.waitFor(() => {
      expect(fetchItem).toHaveBeenCalledWith('calibre-web', '77');
      expect(setSelectedBook).toHaveBeenCalledWith(
        expect.objectContaining({ id: 77, title: 'Hyperion' }),
      );
    });
    expect(onErrorToast).not.toHaveBeenCalled();
  });

  it('clicking a saved audiobook card calls fetchLibraryItem("audiobookshelf", "<id>") and opens the detail', async () => {
    const setSelectedAudiobook = vi.fn();
    const onErrorToast = vi.fn();
    const latestReqIdRef = { current: 0 };
    const fetchItem = vi.fn().mockResolvedValue({
      format: 'audiobook',
      item: {
        id: 'abs-99',
        libraryId: 'lib-1',
        title: 'The Fall of Hyperion',
        subtitle: null,
        authors: ['Dan Simmons'],
        narrators: ['Victor Bevine'],
        seriesName: 'Hyperion Cantos #2',
        publishedYear: '1990',
        description: null,
        genres: ['Sci-Fi'],
        durationSeconds: 42000,
        numChapters: 30,
        addedAt: '2026-01-01T00:00:00.000Z',
        coverUrl: '/api/audiobooks/abs-99/cover',
        downloadUrl: '/api/audiobooks/abs-99/download',
      },
    });

    const onOpen = vi.fn((itemId: string) => {
      void openSavedLibraryItem({
        target: {
          sourceId: 'audiobookshelf',
          format: 'audiobook',
          onOpen: setSelectedAudiobook,
        },
        externalId: itemId,
        latestReqIdRef,
        errorMessage: 'Could not open this audiobook.',
        logTag: '[AudiobooksView]',
        onErrorToast,
        fetchItem,
      });
    });

    const html = renderToStaticMarkup(
      <SavedAudiobooksGrid
        items={[
          {
            kind: 'audiobook',
            itemId: 'abs-99',
            title: 'The Fall of Hyperion',
            authors: ['Dan Simmons'],
            coverUrl: '/api/audiobooks/abs-99/cover',
            savedAt: '2026-01-01T00:00:00.000Z',
          },
        ]}
        onOpen={onOpen}
      />,
    );

    expect(html).toContain('<button type="button"');
    expect(html).toContain('aria-label="The Fall of Hyperion"');

    onOpen('abs-99');
    await vi.waitFor(() => {
      expect(fetchItem).toHaveBeenCalledWith('audiobookshelf', 'abs-99');
      expect(setSelectedAudiobook).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'abs-99', title: 'The Fall of Hyperion' }),
      );
    });
    expect(onErrorToast).not.toHaveBeenCalled();
  });
});
