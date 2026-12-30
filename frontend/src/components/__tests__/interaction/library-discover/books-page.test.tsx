// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type BookCollectionSummary,
  type BookDownloadRecord,
  type BookItem,
  type CollectionGapsResponse,
  type LibraryGenre,
  type LibraryGenreItem,
  type SavedItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { useBooks } from '../../../../hooks';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { BooksView } from '../../../views/BooksView';
import { LibraryGenresPanel } from '../../../views/LibraryGenresPanel';
import { SeriesGapsPanel } from '../../../views/SeriesGapsPanel';

const FEATURES = new Set<string>([
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
  FEATURE_IDS.ereaderDelivery,
  FEATURE_IDS.issues,
]);

const BOOK_NEW: BookItem = {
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
  hasAudiobook: true,
};

const BOOK_HOT: BookItem = {
  id: 8,
  title: 'Foundation',
  authors: ['Isaac Asimov'],
  published: '1951-06-01',
  summary: 'Psychohistory.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  hasAudiobook: false,
};

const BOOK_ALL: BookItem = {
  id: 9,
  title: 'Hyperion',
  authors: ['Dan Simmons'],
  published: '1989-05-26',
  summary: 'Shrike pilgrimage.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'pdf', mimeType: 'application/pdf' }],
  hasAudiobook: false,
};

const BOOK_SERIES_2: BookItem = {
  id: 10,
  title: 'Dune Messiah',
  authors: ['Frank Herbert'],
  published: '1969-10-15',
  summary: 'MuadDib.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  seriesName: 'Dune Chronicles',
  seriesPosition: 2,
  hasAudiobook: false,
};

const SAVED_BOOK: SavedItem = {
  kind: 'book',
  itemId: '7',
  title: 'Dune',
  authors: ['Frank Herbert'],
  coverUrl: null,
  savedAt: '2026-01-05T12:00:00.000Z',
};

const SAVED_AUDIOBOOK: SavedItem = {
  kind: 'audiobook',
  itemId: 'abs-1',
  title: 'Neuromancer',
  authors: ['William Gibson'],
  coverUrl: null,
  savedAt: '2026-01-05T12:00:00.000Z',
};

const DOWNLOAD_RECORD: BookDownloadRecord = {
  id: 101,
  bookId: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  format: 'epub',
  downloadedAt: '2026-01-06T12:00:00.000Z',
};

const SHELVES: readonly BookCollectionSummary[] = [
  { id: '1', kind: 'shelf', name: 'Sci-Fi Classics', itemCount: 2 },
];

const SERIES: readonly BookCollectionSummary[] = [
  { id: '10', kind: 'series', name: 'Dune Chronicles', itemCount: 2 },
];

const GENRES: readonly LibraryGenre[] = [
  { name: 'Sci-Fi', itemCount: 3, format: 'ebook' },
  { name: 'Fantasy', itemCount: 1, format: 'ebook' },
];

const GENRE_ITEMS: readonly LibraryGenreItem[] = [
  {
    externalId: '7',
    title: 'Dune',
    authors: ['Frank Herbert'],
    coverUrl: null,
    format: 'ebook',
  },
];

const GAPS_RESPONSE: CollectionGapsResponse = {
  pending: 0,
  generatedAt: '2026-01-01T00:00:00.000Z',
  sources: [{ id: 'calibre-web', label: 'Calibre-Web', state: 'ready', reason: null }],
  series: [
    {
      sourceId: 'calibre-web',
      seriesId: '10',
      seriesName: 'Dune Chronicles',
      contentType: 'ebook',
      author: 'Frank Herbert',
      owned: [{ title: 'Dune', position: 1 }],
      missing: [
        {
          provider: 'hardcover',
          providerId: 'hc-3',
          title: 'Children of Dune',
          position: 3,
          year: 1976,
          contentType: 'ebook',
          requested: false,
        },
      ],
    },
  ],
};

function BooksHarness({ isAdmin = false }: { readonly isAdmin?: boolean }) {
  const state = useBooks(true, 'csrf-1', 1);
  return (
    <FeaturesProvider available={FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={isAdmin}
        navigate={vi.fn()}
        initialQuotas={[]}
      >
        <BooksView
          state={state}
          availableFeatures={FEATURES}
          isAdmin={isAdmin}
          csrfToken="csrf-1"
          userId={1}
        />
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

function baseBookRoutes() {
  return {
    'GET /api/books?feed=new': {
      configured: true,
      feed: 'new',
      query: '',
      books: [BOOK_NEW],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books?feed=hot': {
      configured: true,
      feed: 'hot',
      query: '',
      books: [BOOK_HOT],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books?feed=all': {
      configured: true,
      feed: 'all',
      query: '',
      books: [BOOK_ALL],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books?feed=new&q=dune': {
      configured: true,
      feed: 'new',
      query: 'dune',
      books: [BOOK_NEW],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books?feed=new&q=zzznomatch': {
      configured: true,
      feed: 'new',
      query: 'zzznomatch',
      books: [],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books?q=Frank+Herbert': {
      configured: true,
      feed: 'new',
      query: 'Frank Herbert',
      books: [BOOK_NEW, BOOK_SERIES_2],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books/activity': {
      bookmarks: [],
      downloads: [DOWNLOAD_RECORD],
    },
    'GET /api/saved': { items: [SAVED_BOOK] },
    'GET /api/books/ereaders': {
      smtpConfigured: false,
      devices: [],
    },
    'GET /api/books/collections': {
      configured: true,
      shelves: SHELVES,
      series: SERIES,
    },
    'GET /api/books/collections/shelf/1': {
      configured: true,
      feed: 'all',
      query: '',
      books: [BOOK_NEW, BOOK_HOT],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/books/collections/series/10': {
      configured: true,
      feed: 'all',
      query: '',
      books: [BOOK_NEW, BOOK_SERIES_2],
      hasMore: false,
      nextOffset: null,
    },
    'GET /api/onboarding/cards?placement=books': { cards: [] },
    'POST /api/library/formats': { results: {}, itemResults: [] },
  };
}

describe('BooksView interactions', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('switches library sort tabs (New, Popular, All books), saved tab, and downloads tab', async () => {
    const { calls } = stubFetch({
      ...baseBookRoutes(),
      'GET /api/library/items/calibre-web/7': {
        format: 'ebook',
        sourceId: 'calibre-web',
        item: BOOK_NEW,
      },
    });

    const { user } = renderWithProviders(<BooksHarness />);

    expect(await screen.findByRole('button', { name: 'Dune' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Popular' }));
    expect(await screen.findByRole('button', { name: 'Foundation' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'GET' && c.url === '/api/books?feed=hot')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'All books' }));
    expect(await screen.findByRole('button', { name: 'Hyperion' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'GET' && c.url === '/api/books?feed=all')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'My downloads (1)' }));
    const downloadLink = await screen.findByRole('link', { name: 'EPUB' });
    expect(downloadLink.getAttribute('href')).toBe(
      '/api/books/7/download/epub?title=Dune&authors=Frank+Herbert',
    );

    await user.click(screen.getByRole('button', { name: 'Saved (1)' }));
    const savedCard = await screen.findByRole('button', { name: 'Dune' });
    await user.click(savedCard);

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/library/items/calibre-web/7'),
      ).toBe(true);
    });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'Dune' })).toBeTruthy();
  });

  it('does not show saved items of other kinds in the Saved tab', async () => {
    stubFetch({ ...baseBookRoutes(), 'GET /api/saved': { items: [SAVED_AUDIOBOOK] } });
    const { user } = renderWithProviders(<BooksHarness />);

    await user.click(await screen.findByRole('button', { name: 'Saved' }));

    expect(await screen.findByText('No saved books yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Neuromancer' })).toBeNull();
  });

  it('shows a book saved from its window on the Saved tab after closing it', async () => {
    const saved: SavedItem[] = [];
    const { calls } = stubFetch({
      ...baseBookRoutes(),
      'GET /api/saved': () => ({ items: [...saved] }),
      'PUT /api/saved': () => {
        saved.push(SAVED_BOOK);
        return { items: [...saved] };
      },
    });
    const { user } = renderWithProviders(<BooksHarness />);

    await user.click(await screen.findByRole('button', { name: 'Dune' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save book' }));
    expect(
      await within(dialog).findByRole('button', { name: 'Remove from saved' }),
    ).toBeTruthy();
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/api/saved');
    expect(JSON.parse(String(put?.init?.body))).toMatchObject({ kind: 'book', itemId: '7' });

    await user.click(within(dialog).getByRole('button', { name: /close/i }));
    await user.click(await screen.findByRole('button', { name: 'Saved (1)' }));

    expect(await screen.findByRole('button', { name: 'Dune' })).toBeTruthy();
  });

  it('filters books with the search box and shows empty state when nothing matches', async () => {
    const { calls } = stubFetch(baseBookRoutes());
    const { user } = renderWithProviders(<BooksHarness />);

    expect(await screen.findByRole('button', { name: 'Dune' })).toBeTruthy();

    const searchInput = screen.getByRole('searchbox', { name: 'Search eBooks' });
    await user.type(searchInput, 'zzznomatch');

    expect(await screen.findByText('No matching books found')).toBeTruthy();
    expect(
      calls.some((c) => c.method === 'GET' && c.url === '/api/books?feed=new&q=zzznomatch'),
    ).toBe(true);

    await user.clear(searchInput);
    await user.type(searchInput, 'dune');
    expect(await screen.findByRole('button', { name: 'Dune' })).toBeTruthy();
  });

  it('filters and opens a shelf collection, opens a book card window, and returns to All Books', async () => {
    const { calls } = stubFetch(baseBookRoutes());
    const { user } = renderWithProviders(<BooksHarness />);

    await screen.findByRole('button', { name: 'Dune' });

    const filterBtn = screen.getByRole('button', { name: 'Filter by shelf or series' });
    await user.click(filterBtn);

    const dropdown = await screen.findByRole('region', { name: 'Shelves and series filter' });
    const filterSearch = within(dropdown).getByRole('searchbox', {
      name: 'Filter shelves and series',
    });
    await user.type(filterSearch, 'Sci-Fi');
    expect(within(dropdown).queryByRole('button', { name: /Dune Chronicles/ })).toBeNull();

    await user.click(within(dropdown).getByRole('button', { name: 'Sci-Fi Classics (2)' }));

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/books/collections/shelf/1'),
      ).toBe(true);
    });
    expect(await screen.findByRole('heading', { level: 2, name: 'Shelf: Sci-Fi Classics' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Foundation' })).toBeTruthy();

    // Open a book card from inside the shelf view
    await user.click(screen.getByRole('button', { name: 'Dune' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'Dune' })).toBeTruthy();
    expect(within(dialog).getAllByRole('link', { name: 'Download Dune (EPUB)' }).length).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('button', { name: 'Close book details' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Back to All Books' }));
    expect(screen.queryByRole('heading', { level: 2, name: 'Shelf: Sci-Fi Classics' })).toBeNull();
  });

  it('opens Genres via LibraryGenresPanel, drills into a genre, and goes back', async () => {
    const { calls } = stubFetch({
      ...baseBookRoutes(),
      'GET /api/library/genres': { genres: GENRES },
      'GET /api/library/genres/Sci-Fi': { genre: 'Sci-Fi', items: GENRE_ITEMS },
    });

    const { user } = renderWithProviders(<BooksHarness />);
    await screen.findByRole('button', { name: 'Dune' });

    await user.click(screen.getByRole('button', { name: 'Genres' }));
    const sciFiGenreBtn = await screen.findByRole('button', { name: 'Browse Sci-Fi (3)' });
    await user.click(sciFiGenreBtn);

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/library/genres/Sci-Fi'),
      ).toBe(true);
    });
    expect(await screen.findByRole('heading', { level: 2, name: 'Sci-Fi' })).toBeTruthy();
    expect(await screen.findByText('Dune')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back to Genres' }));
    expect(await screen.findByRole('button', { name: 'Browse Fantasy (1)' })).toBeTruthy();
  });

  it('opens Missing (SeriesGapsPanel), requests a missing volume, and admin refreshes gaps', async () => {
    const { calls } = stubFetch({
      ...baseBookRoutes(),
      'GET /api/library/series-gaps': GAPS_RESPONSE,
      'POST /api/library/series-gaps/refresh': { started: true },
      'POST /api/requests/books': {
        request: {
          id: 99,
          userId: 1,
          username: 'alice',
          kind: 'ebook',
          externalId: 'hc-3',
          title: 'Children of Dune',
          authors: ['Frank Herbert'],
          publishYear: 1976,
          isbn: null,
          coverUrl: null,
          status: 'pending',
          note: '',
          download: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    });

    const { user } = renderWithProviders(<BooksHarness isAdmin={true} />);
    await screen.findByRole('button', { name: 'Dune' });

    await user.click(screen.getByRole('button', { name: 'Missing' }));
    expect(await screen.findByText('Dune Chronicles')).toBeTruthy();
    expect(screen.getByText('Children of Dune')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Request Children of Dune' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/requests/books')).toBe(true);
    });
    const postReq = calls.find((c) => c.method === 'POST' && c.path === '/api/requests/books')!;
    expect(JSON.parse(String(postReq.init?.body))).toMatchObject({
      kind: 'ebook',
      externalId: 'hc-3',
      title: 'Children of Dune',
      seriesName: 'Dune Chronicles',
      seriesPosition: 3,
    });
    expect(await screen.findByText('Requested')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'POST' && c.path === '/api/library/series-gaps/refresh'),
      ).toBe(true);
    });
  });

  it('shows an error alert when loading books fails', async () => {
    stubFetch({
      ...baseBookRoutes(),
      'GET /api/books?feed=new': errorResponse(502, 'Calibre-Web offline'),
    });

    renderWithProviders(<BooksHarness />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Calibre-Web offline');
  });

  it('renders LibraryGenresPanel and SeriesGapsPanel directly when mounted standalone', async () => {
    stubFetch({
      'GET /api/library/series-gaps': GAPS_RESPONSE,
    });
    const onSelectGenre = vi.fn();
    const { user, unmount } = renderWithProviders(
      <LibraryGenresPanel
        format="ebook"
        genres={GENRES}
        loading={false}
        error={null}
        selectedGenre={null}
        items={[]}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={onSelectGenre}
        onBack={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Browse Sci-Fi (3)' }));
    expect(onSelectGenre).toHaveBeenCalledWith('Sci-Fi');
    unmount();

    renderWithProviders(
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
        <SeriesGapsPanel format="ebook" csrfToken="csrf-1" isAdmin={false} />
      </TitleActionsProvider>,
    );
    expect(await screen.findByText('Children of Dune')).toBeTruthy();
  });
});
