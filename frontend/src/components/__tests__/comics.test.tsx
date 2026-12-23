import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type ComicBook,
  type ComicItem,
  type ComicSeries,
  type LibraryItemResponse,
} from '@homelobby/shared';
import { ComicsView } from '../views';
import {
  ComicBookList,
  ComicSeriesDetailModal,
  ComicSeriesGrid,
} from '../views/comics/ComicParts';
import { comicBookFacts, comicBookNumberLabel } from '../views/comics/comicFormat';
import { ComicFormatSection } from '../media/libraryFormats/ComicFormatSection';
import { getLibraryFormatSection } from '../media';
import { fetchComicSeries, fetchComics } from '../../services';
import { createDefaultPageRegistry, isTabVisible, visibleNavItems } from '../../pages';

const series: ComicSeries = {
  sourceId: 'komga',
  id: 'S1',
  libraryId: 'L1',
  title: 'Test <b>Series</b>',
  summary: 'A story <script>alert(1)</script>',
  publisher: 'Pub House',
  status: 'ONGOING',
  genres: ['Action'],
  authors: ['Ann Author'],
  bookCount: 3,
  coverUrl: '/api/comics/komga/S1/cover',
};

const books: ComicBook[] = [
  {
    id: 'B1',
    title: 'Vol 1',
    number: '1',
    pageCount: 20,
    sizeBytes: 5 * 1024 * 1024,
    fileType: 'CBZ',
    coverUrl: '/api/comics/komga/S1/books/B1/cover',
    downloadUrl: '/api/comics/komga/S1/books/B1/download',
  },
  {
    id: 'B2',
    title: 'Special',
    number: null,
    pageCount: null,
    sizeBytes: null,
    fileType: null,
    coverUrl: null,
    downloadUrl: '/api/comics/komga/S1/books/B2/download',
  },
];

describe('comic formatting', () => {
  it('builds facts and number labels, hiding what is missing', () => {
    expect(comicBookFacts(books[0]!)).toEqual(['CBZ', '20 pages', '5.0 MB']);
    expect(comicBookFacts(books[1]!)).toEqual([]);
    expect(comicBookNumberLabel('3')).toBe('#3');
    expect(comicBookNumberLabel('Annual 1')).toBe('Annual 1');
    expect(comicBookNumberLabel(null)).toBeNull();
  });
});

describe('comic components', () => {
  it('renders the series grid with title, creator, count and cover, escaping markup', () => {
    const html = renderToStaticMarkup(<ComicSeriesGrid series={[series]} gridClass="grid" onOpen={vi.fn()} />);
    expect(html).toContain('Ann Author');
    expect(html).toContain('3 books');
    expect(html).toContain('/api/comics/komga/S1/cover');
    expect(html).not.toContain('<b>Series</b>');
  });

  it('omits the book count when the source does not report one', () => {
    const html = renderToStaticMarkup(
      <ComicSeriesGrid series={[{ ...series, bookCount: 0 }]} gridClass="grid" onOpen={vi.fn()} />,
    );
    expect(html).toContain('Ann Author');
    expect(html).not.toContain('0 books');
  });

  it('renders books in order with download links', () => {
    const html = renderToStaticMarkup(<ComicBookList books={books} />);
    expect(html.indexOf('Vol 1')).toBeLessThan(html.indexOf('Special'));
    expect(html).toContain('href="/api/comics/komga/S1/books/B1/download"');
    expect(html).toContain('download=""');
    expect(html).toContain('aria-label="Download Special"');
    expect(html).toContain('#1');
    expect(html).toContain('CBZ · 20 pages · 5.0 MB');
  });

  it('renders the detail modal with load-more and escapes the summary', () => {
    const base = {
      series,
      books,
      totalBooks: 80,
      loading: false,
      error: null,
      onLoadMore: vi.fn(),
      onClose: vi.fn(),
    };
    const more = renderToStaticMarkup(<ComicSeriesDetailModal {...base} hasMore />);
    expect(more).toContain('role="dialog"');
    expect(more).toContain('80 books');
    expect(more).toContain('Load more books');
    expect(more).not.toContain('<script>');
    expect(more).toContain('&lt;script&gt;');
    expect(renderToStaticMarkup(<ComicSeriesDetailModal {...base} hasMore={false} />)).not.toContain(
      'Load more books',
    );
    const failed = renderToStaticMarkup(
      <ComicSeriesDetailModal {...base} books={[]} hasMore={false} error="Unable to load books." />,
    );
    expect(failed).toContain('role="alert"');
  });

  it('renders the page view shell with search and refresh', () => {
    const html = renderToStaticMarkup(<ComicsView />);
    expect(html).toContain('Search comics...');
    expect(html).toContain('aria-label="Refresh comics"');
  });
});

describe('comic Formats panel section', () => {
  const item: ComicItem = { ...series, books, totalBooks: 2 };

  it('registers a comic section that renders a series row', () => {
    const section = getLibraryFormatSection('comic');
    expect(section?.label).toBe('Comic');
    const entry: LibraryItemResponse = { format: 'comic', sourceId: 'komga', item };
    const html = renderToStaticMarkup(<>{section?.render(entry, { csrfToken: null })}</>);
    expect(html).toContain('data-library-format="comic"');
    expect(html).toContain('2 books');
    expect(html).toContain('Show books');
  });

  it('downloads a single-book series directly and truncates long series', () => {
    const single: ComicItem = { ...item, books: [books[0]!], totalBooks: 1 };
    const html = renderToStaticMarkup(<ComicFormatSection item={single} ctx={{ csrfToken: null }} />);
    expect(html).toContain('href="/api/comics/komga/S1/books/B1/download"');
    expect(html).toContain('1 book<');
    expect(html).not.toContain('Show books');
  });
});

describe('comics page registration', () => {
  it('is hidden unless the comics feature is available', () => {
    const registry = createDefaultPageRegistry();
    const media = [FEATURE_IDS.audiobooks, FEATURE_IDS.comics];
    const off = visibleNavItems(registry.list(), new Set([FEATURE_IDS.audiobooks]), media, 'user');
    const on = visibleNavItems(
      registry.list(),
      new Set([FEATURE_IDS.audiobooks, FEATURE_IDS.comics]),
      media,
      'user',
    );
    expect(off.map((p) => p.id)).not.toContain('comics');
    expect(on.map((p) => p.id)).toContain('comics');
    expect(on.findIndex((p) => p.id === 'audiobooks')).toBeLessThan(on.findIndex((p) => p.id === 'comics'));
    expect(isTabVisible('comics', off, registry)).toBe(false);
    expect(isTabVisible('comics', on, registry)).toBe(true);
    expect(registry.get('comics')?.requiresAnyFeature).toEqual([FEATURE_IDS.comics]);
  });
});

describe('comics api client', () => {
  const listBody = {
    configured: true,
    items: [series],
    hasMore: false,
    libraries: [{ sourceId: 'komga', id: 'L1', name: 'Comics' }],
  };
  const detailBody = { series, books, totalBooks: 2, hasMore: false };
  const ok = (body: unknown): typeof fetch =>
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

  it('builds list and detail URLs and validates the response', async () => {
    const listFetch = ok(listBody);
    const list = await fetchComics({ q: ' hello world ', page: 2, limit: 24, library: 'komga:L1' }, listFetch);
    expect(list.libraries).toHaveLength(1);
    expect(vi.mocked(listFetch).mock.calls[0]?.[0]).toBe(
      '/api/comics?q=hello+world&page=2&limit=24&library=komga%3AL1',
    );

    const detailFetch = ok(detailBody);
    const detail = await fetchComicSeries('komga', 'S1', { offset: 50, limit: 50 }, detailFetch);
    expect(detail.books).toHaveLength(2);
    expect(vi.mocked(detailFetch).mock.calls[0]?.[0]).toBe('/api/comics/komga/S1?offset=50&limit=50');
  });

  it('rejects a malformed payload', async () => {
    await expect(fetchComics({}, ok({ configured: true }))).rejects.toThrow();
  });
});
