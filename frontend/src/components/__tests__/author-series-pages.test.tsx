// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type AudiobookItem,
  type BookDiscoverItem,
  type BookItem,
  type BookSearchResult,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../actions';
import { tryNavigateBrowseTarget } from '../../App';
import { bookRef, audiobookRef, discoverBookRef } from '../../detail';
import { FeaturesProvider } from '../../features';
import { initHistory, parseBrowseTarget, parseRoute } from '../../navigation';
import { resetLayersForTests } from '../../navigation/layers';
import { bookSearchResultToDiscoverItem } from '../../search';
import { renderWithProviders, stubFetch } from '../../test/dom';
import {
  CollectionPageView,
  bookAuthorSource,
  bookSeriesSource,
  decodeNameEntity,
  encodeNameEntity,
  getBrowseSource,
  type BrowseHost,
} from '../browse';
import { AudiobookDetailModal, BookDetailModal, BookRequestModal } from '../media';
import { installFakeWindow } from './fake-window';

const ALL_BOOK_FEATURES = new Set<string>([
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
  FEATURE_IDS.ereaderDelivery,
  FEATURE_IDS.issues,
]);

const ENTITY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function makeBook(overrides: Partial<BookItem> = {}): BookItem {
  return {
    id: 1,
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    summary: 'A lone astronaut must save Earth.',
    published: '2021-05-04',
    categories: ['Sci-Fi'],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    seriesName: null,
    seriesPosition: null,
    ...overrides,
  };
}

function makeAudiobook(overrides: Partial<AudiobookItem> = {}): AudiobookItem {
  return {
    id: 'ab-1',
    libraryId: 'lib-1',
    title: 'The Martian',
    subtitle: null,
    authors: ['Weir, Andy'],
    narrators: ['R.C. Bray'],
    seriesName: null,
    publishedYear: '2014',
    description: null,
    genres: ['Sci-Fi'],
    durationSeconds: 36000,
    numChapters: 20,
    addedAt: null,
    coverUrl: 'https://example.com/martian.jpg',
    downloadUrl: '/api/audiobooks/ab-1/download',
    ...overrides,
  };
}

function makeSearchResult(overrides: Partial<BookSearchResult> = {}): BookSearchResult {
  return {
    externalId: 'ol-1',
    title: 'Artemis',
    authors: ['Andy Weir'],
    publishYear: 2017,
    isbn: '9780553448122',
    coverUrl: null,
    description: null,
    seriesName: null,
    seriesPosition: null,
    rating: null,
    provider: 'openlibrary',
    sourceUrl: null,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  resetLayersForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('nameEntity encoding', () => {
  it('round-trips names with accents, apostrophes, commas, and spaces while matching entity id pattern', () => {
    const samples = [
      'Andy Weir',
      'José Saramago',
      'Åsa Larsson',
      'François Mauriac',
      "Flannery O'Connor",
      'Assassin’s Apprentice',
      'Tolkien, J. R. R.',
      'Dune Chronicles: Part 1 / 2',
    ];
    for (const sample of samples) {
      const encoded = encodeNameEntity(sample);
      expect(encoded).toMatch(ENTITY_ID_PATTERN);
      expect(encoded.startsWith('n')).toBe(true);
      expect(decodeNameEntity(encoded)).toBe(sample);
    }
  });

  it('returns null for malformed, empty, or invalid UTF-8 entity ids', () => {
    expect(decodeNameEntity('')).toBeNull();
    expect(decodeNameEntity('bad')).toBeNull();
    expect(decodeNameEntity('n')).toBeNull();
    expect(decodeNameEntity('n!')).toBeNull();
    expect(decodeNameEntity('nA')).toBeNull();
    expect(decodeNameEntity('n___')).toBeNull();
  });

  it('registers book-author and book-series browse sources with empty listEntities', async () => {
    expect(getBrowseSource('book-author')).toBe(bookAuthorSource);
    expect(getBrowseSource('book-series')).toBe(bookSeriesSource);
    await expect(bookAuthorSource.listEntities()).resolves.toEqual([]);
    await expect(bookSeriesSource.listEntities()).resolves.toEqual([]);
  });
});

/** The header chip and the tool key share a name; this is the one in the window's tool row. */
function seriesToolKey(series: string): HTMLElement {
  const row = document.querySelector<HTMLElement>('[data-tool-row="tools"]');
  if (row === null) throw new Error('No tool row');
  return within(row).getByRole('button', { name: `Open series ${series}` });
}

describe('title window navigation buttons', () => {
  it('More by <author> opens the author person window and Series: <name> opens the series window', async () => {
    const navigate = vi.fn();
    const openDetail = vi.fn();
    const onClose = vi.fn();
    const book = makeBook({ id: 42, authors: ['Andy Weir'], seriesName: 'Hail Mary' });

    const { user } = renderWithProviders(
      <FeaturesProvider available={ALL_BOOK_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={navigate}
          openDetail={openDetail}
          skipFetch
        >
          <BookDetailModal
            book={book}
            seriesTitle="Hail Mary"
            onClose={onClose}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'More by Andy Weir' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(openDetail).toHaveBeenCalledWith({
      provider: 'people',
      kind: 'book-authors',
      id: encodeURIComponent('Andy Weir'),
    });

    openDetail.mockClear();
    onClose.mockClear();
    navigate.mockClear();

    await user.click(seriesToolKey('Hail Mary'));
    expect(onClose).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(openDetail).toHaveBeenCalledWith({
      provider: 'book-series',
      kind: 'series',
      id: 'Hail Mary',
    });
  });

  it('More by <author> and Series: <name> work in audiobook and discover-book windows too', async () => {
    const navigate = vi.fn();
    const openDetail = vi.fn();
    const onClose = vi.fn();
    const audiobook = makeAudiobook({
      authors: ['Frank Herbert'],
      seriesName: 'Dune Chronicles #1',
    });
    const discoverBook: BookDiscoverItem = {
      id: 'hc-1',
      title: 'Dune Messiah',
      authors: ['Frank Herbert'],
      year: 1969,
      coverUrl: null,
      description: null,
      rating: null,
      isbn: null,
      seriesName: 'Dune Chronicles',
      seriesPosition: 2,
      provider: 'hardcover',
      genres: [],
    };

    const { user, rerender } = renderWithProviders(
      <FeaturesProvider available={ALL_BOOK_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={navigate}
          openDetail={openDetail}
          skipFetch
        >
          <AudiobookDetailModal item={audiobook} onClose={onClose} />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    await user.click(seriesToolKey('Dune Chronicles'));
    expect(onClose).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(openDetail).toHaveBeenCalledWith({
      provider: 'book-series',
      kind: 'series',
      id: 'Dune Chronicles',
    });

    openDetail.mockClear();

    rerender(
      <FeaturesProvider available={ALL_BOOK_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={navigate}
          openDetail={openDetail}
          skipFetch
        >
          <BookRequestModal book={discoverBook} csrfToken="csrf-1" onClose={onClose} />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'More by Frank Herbert' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(openDetail).toHaveBeenCalledWith({
      provider: 'people',
      kind: 'book-authors',
      id: encodeURIComponent('Frank Herbert'),
    });
  });
});

describe('bookAuthorSource & bookSeriesSource', () => {
  it('lists library ebooks, audiobooks and requestable books by that author only, without duplicates', async () => {
    const ebook = makeBook({
      id: 10,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });
    const nonMatchingEbook = makeBook({
      id: 11,
      title: 'Unrelated Book',
      authors: ['Jane Doe'],
    });
    const audiobook = makeAudiobook({
      id: 'ab-20',
      title: 'The Martian',
      authors: ['Weir, Andy'],
    });
    const nonMatchingAudiobook = makeAudiobook({
      id: 'ab-21',
      title: 'Other Audio',
      authors: ['Someone Else'],
    });
    const duplicateRequest = makeSearchResult({
      externalId: 'ol-dup',
      title: 'Project Hail Mary',
      authors: ['Weir, Andy'],
    });
    const duplicateAudioRequest = makeSearchResult({
      externalId: 'ol-dup-audio',
      title: 'The Martian',
      authors: ['Andy Weir'],
    });
    const uniqueRequest = makeSearchResult({
      externalId: 'ol-artemis',
      title: 'Artemis',
      authors: ['Andy Weir'],
    });
    const nonMatchingRequest = makeSearchResult({
      externalId: 'ol-other',
      title: 'Not Andy',
      authors: ['Bob Smith'],
    });

    stubFetch({
      'GET /api/books': {
        configured: true,
        feed: 'all',
        query: 'Andy Weir',
        books: [ebook, nonMatchingEbook],
        hasMore: false,
        nextOffset: null,
      },
      'GET /api/audiobooks': {
        configured: true,
        items: [audiobook, nonMatchingAudiobook],
        total: 2,
      },
      'GET /api/requests/books/search': {
        query: 'Andy Weir',
        source: 'openlibrary',
        results: [duplicateRequest, duplicateAudioRequest, uniqueRequest, nonMatchingRequest],
      },
    });

    const host: BrowseHost = { openDetail: vi.fn() };
    renderWithProviders(
      <CollectionPageView
        source={bookAuthorSource}
        entityId={encodeNameEntity('Andy Weir')}
        host={host}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Andy Weir' })).toBeTruthy();
    });

    expect(screen.getByText('Project Hail Mary')).toBeTruthy();
    expect(screen.getByText('The Martian')).toBeTruthy();
    expect(screen.getByText('Artemis')).toBeTruthy();
    expect(screen.queryByText('Unrelated Book')).toBeNull();
    expect(screen.queryByText('Other Audio')).toBeNull();
    expect(screen.queryByText('Not Andy')).toBeNull();

    // Order must be ebooks, audiobooks, then requestable; duplicates of library titles dropped.
    const titles = screen
      .getAllByRole('heading', { level: 3 })
      .map((el) => el.textContent);
    expect(titles).toEqual(['Project Hail Mary', 'The Martian', 'Artemis']);

    expect(screen.getByText('Ebook')).toBeTruthy();
    expect(screen.getByText('AUDIOBOOK')).toBeTruthy();
    expect(screen.getByText('Request')).toBeTruthy();
  });

  it('matches diacritic-insensitive author names and skips failed endpoints', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ebook = makeBook({
      id: 31,
      title: 'Blindness',
      authors: ['Saramago, Jose'],
    });
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/books')) {
        return new Response(
          JSON.stringify({
            configured: true,
            feed: 'all',
            query: 'José Saramago',
            books: [ebook],
            hasMore: false,
            nextOffset: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error('Service down');
    });
    vi.stubGlobal('fetch', fetchMock);

    const host: BrowseHost = { openDetail: vi.fn() };
    renderWithProviders(
      <CollectionPageView
        source={bookAuthorSource}
        entityId={encodeNameEntity('José Saramago')}
        host={host}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Blindness')).toBeTruthy();
    });
    warn.mockRestore();
  });

  it('splits semicolon-separated author strings when matching an author page', async () => {
    const coauthoredEbook = makeBook({
      id: 41,
      title: 'Destination: Void',
      authors: ['Frank Herbert; John R. Edwardson'],
    });
    const coauthoredAudio = makeAudiobook({
      id: 'ab-41',
      title: 'The Jesus Incident',
      authors: ['Herbert, Frank; Ransom, Bill'],
    });
    const unrelatedEbook = makeBook({
      id: 42,
      title: 'Other Book',
      authors: ['Jane Doe; John Smith'],
    });

    stubFetch({
      'GET /api/books': {
        configured: true,
        feed: 'all',
        query: 'John R. Edwardson',
        books: [coauthoredEbook, unrelatedEbook],
        hasMore: false,
        nextOffset: null,
      },
      'GET /api/audiobooks': {
        configured: true,
        items: [coauthoredAudio],
        total: 1,
      },
      'GET /api/requests/books/search': {
        query: 'John R. Edwardson',
        source: 'openlibrary',
        results: [],
      },
    });

    const host: BrowseHost = { openDetail: vi.fn() };
    renderWithProviders(
      <CollectionPageView
        source={bookAuthorSource}
        entityId={encodeNameEntity('John R. Edwardson')}
        host={host}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Destination: Void')).toBeTruthy();
    });
    expect(screen.queryByText('The Jesus Incident')).toBeNull();
    expect(screen.queryByText('Other Book')).toBeNull();
  });

  it('orders the series page by series position then title', async () => {
    const pos3Ebook = makeBook({
      id: 1,
      title: 'Children of Dune',
      authors: ['Frank Herbert'],
      seriesName: 'Dune Chronicles',
      seriesPosition: 3,
    });
    const unnumberedEbook = makeBook({
      id: 2,
      title: 'Dune Companion',
      authors: ['Frank Herbert'],
      seriesName: 'Dune Chronicles',
      seriesPosition: null,
    });
    const otherSeriesEbook = makeBook({
      id: 3,
      title: 'Foundation',
      authors: ['Isaac Asimov'],
      seriesName: 'Foundation',
      seriesPosition: 1,
    });
    const pos1Audiobook = makeAudiobook({
      id: 'ab-dune-1',
      title: 'Dune',
      authors: ['Frank Herbert'],
      seriesName: 'Dune Chronicles #1',
    });
    const pos2Request = makeSearchResult({
      externalId: 'ol-dune-2',
      title: 'Dune Messiah',
      authors: ['Frank Herbert'],
      seriesName: 'Dune Chronicles',
      seriesPosition: 2,
    });

    stubFetch({
      'GET /api/books': {
        configured: true,
        feed: 'all',
        query: 'Dune Chronicles',
        books: [pos3Ebook, unnumberedEbook, otherSeriesEbook],
        hasMore: false,
        nextOffset: null,
      },
      'GET /api/audiobooks': {
        configured: true,
        items: [pos1Audiobook],
        total: 1,
      },
      'GET /api/requests/books/search': {
        query: 'Dune Chronicles',
        source: 'openlibrary',
        results: [pos2Request],
      },
    });

    const host: BrowseHost = { openDetail: vi.fn() };
    renderWithProviders(
      <CollectionPageView
        source={bookSeriesSource}
        entityId={encodeNameEntity('Dune Chronicles')}
        host={host}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Children of Dune')).toBeTruthy();
    });

    expect(screen.queryByText('Foundation')).toBeNull();
    const titles = screen
      .getAllByRole('heading', { level: 3 })
      .map((el) => el.textContent);
    expect(titles).toEqual([
      'Dune',
      'Dune Messiah',
      'Children of Dune',
      'Dune Companion',
    ]);
  });

  it('clicking each kind of card opens the right title window', async () => {
    const ebook = makeBook({ id: 50, title: 'Library Ebook', authors: ['Author A'] });
    const audiobook = makeAudiobook({ id: 'ab-50', title: 'Library Audio', authors: ['Author A'] });
    const reqEbook = makeSearchResult({
      externalId: 'ol-50',
      title: 'Request Ebook',
      authors: ['Author A'],
      provider: 'hardcover',
    });
    const reqAudio = makeSearchResult({
      externalId: 'abreq-50',
      title: 'Request Audio',
      authors: ['Author A'],
      provider: 'audiobookrequest',
    });

    stubFetch({
      'GET /api/books': {
        configured: true,
        feed: 'all',
        query: 'Author A',
        books: [ebook],
        hasMore: false,
        nextOffset: null,
      },
      'GET /api/audiobooks': {
        configured: true,
        items: [audiobook],
        total: 1,
      },
      'GET /api/requests/books/search': {
        query: 'Author A',
        source: 'openlibrary',
        results: [reqEbook, reqAudio],
      },
    });

    const openDetail = vi.fn();
    const host: BrowseHost = { openDetail };
    const { user } = renderWithProviders(
      <CollectionPageView
        source={bookAuthorSource}
        entityId={encodeNameEntity('Author A')}
        host={host}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Library Ebook' })).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: 'Library Ebook' }));
    expect(openDetail).toHaveBeenLastCalledWith(bookRef(ebook));

    await user.click(screen.getByRole('button', { name: 'Library Audio' }));
    expect(openDetail).toHaveBeenLastCalledWith(audiobookRef(audiobook));

    await user.click(screen.getByRole('button', { name: 'Request Ebook' }));
    expect(openDetail).toHaveBeenLastCalledWith(
      discoverBookRef(bookSearchResultToDiscoverItem(reqEbook), 'ebook'),
    );

    await user.click(screen.getByRole('button', { name: 'Request Audio' }));
    expect(openDetail).toHaveBeenLastCalledWith(
      discoverBookRef(bookSearchResultToDiscoverItem(reqAudio), 'audiobook'),
    );
  });

  it('shows the unavailable message for a bad entity id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const host: BrowseHost = { openDetail: vi.fn() };

    const { rerender } = renderWithProviders(
      <CollectionPageView source={bookAuthorSource} entityId="bad-id" host={host} />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Unknown author');
    });

    rerender(
      <CollectionPageView source={bookSeriesSource} entityId="n!!!" host={host} />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Unknown series');
    });
    warn.mockRestore();
  });
});

describe('browse target routing', () => {
  it('routes browse:book-author/<id> to discover browse with entity case preserved', () => {
    const win = installFakeWindow('');
    initHistory('#/books');

    const encodedId = encodeNameEntity('Andy Weir');
    expect(encodedId).toMatch(/[A-Z]/);
    expect(encodedId).toMatch(/[a-z]/);

    const handled = tryNavigateBrowseTarget(`browse:book-author/${encodedId}`);
    expect(handled).toBe(true);
    expect(win.currentHash()).toBe(`#/discover/browse/book-author/${encodedId}`);
    expect(parseRoute(win.currentHash())).toEqual({
      tab: 'discover',
      filter: 'all',
      browse: { sourceId: 'book-author', entityId: encodedId },
    });

    expect(parseBrowseTarget('browse:book-author/bad!id')).toBeNull();
    expect(parseBrowseTarget('books')).toBeNull();
    expect(tryNavigateBrowseTarget('books')).toBe(false);
  });
});
