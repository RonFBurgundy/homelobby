import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AudiobookItem, BookItem, LibraryGenre, LibraryGenreItem } from '@homelobby/shared';
import { fetchLibraryGenreItems, fetchLibraryGenres } from '../../services';
import { AudiobookDetailModal, BookDetailModal } from '../media';
import { LibraryGenresPanel } from '../views';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_GENRES: readonly LibraryGenre[] = [
  { name: 'Science Fiction', itemCount: 14, format: 'ebook' },
  { name: 'Fantasy', itemCount: 9, format: 'ebook' },
  { name: 'Mystery', itemCount: 7, format: 'audiobook' },
  { name: 'Biography', itemCount: 3, format: 'audiobook' },
];

const SAMPLE_GENRE_ITEMS: readonly LibraryGenreItem[] = [
  {
    externalId: 'eb-1',
    title: 'Dune',
    authors: ['Frank Herbert'],
    coverUrl: '/api/books/1/cover',
    format: 'ebook',
  },
  {
    externalId: 'eb-2',
    title: 'Good Omens',
    authors: ['Terry Pratchett', 'Neil Gaiman'],
    coverUrl: null,
    format: 'ebook',
  },
  {
    externalId: 'ab-1',
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    coverUrl: '/api/audiobooks/ab-1/cover',
    format: 'audiobook',
  },
];

const SAMPLE_BOOK: BookItem = {
  id: 42,
  title: 'Dune',
  authors: ['Frank Herbert'],
  summary: 'Desert planet epic.',
  published: '1965-08-01',
  categories: ['Science Fiction'],
  hasCover: true,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const SAMPLE_AUDIOBOOK: AudiobookItem = {
  id: 'ab-42',
  libraryId: 'lib-1',
  title: 'Dune',
  subtitle: null,
  authors: ['Frank Herbert'],
  narrators: ['Scott Brick'],
  seriesName: 'Dune',
  genres: ['Science Fiction'],
  description: 'Full cast recording.',
  publishedYear: '1965',
  durationSeconds: 75600,
  numChapters: 48,
  addedAt: '2025-01-01T00:00:00.000Z',
  coverUrl: '/api/audiobooks/ab-42/cover',
  downloadUrl: '/api/audiobooks/ab-42/download',
};

describe('libraryIndexApi genre helpers', () => {
  it('fetchLibraryGenres hits GET /api/library/genres and parses LibraryGenresResponseSchema', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      mockJsonResponse({ genres: SAMPLE_GENRES }),
    );

    const genres = await fetchLibraryGenres(fetchMock);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/library/genres');
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
    });
    expect(genres).toEqual(SAMPLE_GENRES);
  });

  it('fetchLibraryGenreItems hits GET /api/library/genres/:genre (URI-encoded) and parses LibraryGenreItemsResponseSchema', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      mockJsonResponse({
        genre: 'Sci-Fi & Fantasy',
        items: [SAMPLE_GENRE_ITEMS[0]],
      }),
    );

    const items = await fetchLibraryGenreItems('Sci-Fi & Fantasy', fetchMock);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `/api/library/genres/${encodeURIComponent('Sci-Fi & Fantasy')}`,
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
    });
    expect(items).toEqual([SAMPLE_GENRE_ITEMS[0]]);
  });
});

describe('LibraryGenresPanel', () => {
  it('renders one HorizontalRail per ebook genre with name and count, excluding audiobook genres', () => {
    const html = renderToStaticMarkup(
      <LibraryGenresPanel
        format="ebook"
        genres={SAMPLE_GENRES}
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

    const sectionMatches = html.match(/<section\b/g) ?? [];
    expect(sectionMatches).toHaveLength(2);
    expect(html).toContain('aria-label="Science Fiction"');
    expect(html).toContain('14');
    expect(html).toContain('aria-label="Fantasy"');
    expect(html).toContain('9');
    expect(html).not.toContain('Mystery');
    expect(html).not.toContain('Biography');
  });

  it('renders one HorizontalRail per audiobook genre with name and count, excluding ebook genres', () => {
    const html = renderToStaticMarkup(
      <LibraryGenresPanel
        format="audiobook"
        genres={SAMPLE_GENRES}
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

    const sectionMatches = html.match(/<section\b/g) ?? [];
    expect(sectionMatches).toHaveLength(2);
    expect(html).toContain('aria-label="Mystery"');
    expect(html).toContain('7');
    expect(html).toContain('aria-label="Biography"');
    expect(html).toContain('3');
    expect(html).not.toContain('Science Fiction');
    expect(html).not.toContain('Fantasy');
  });

  it('renders selected ebook genre items as simple cover cards with title, authors, cover, and back affordance', () => {
    const html = renderToStaticMarkup(
      <LibraryGenresPanel
        format="ebook"
        genres={SAMPLE_GENRES}
        loading={false}
        error={null}
        selectedGenre="Science Fiction"
        items={SAMPLE_GENRE_ITEMS}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    expect(html).toContain('Science Fiction');
    expect(html).toContain('Back to Genres');
    expect(html).toContain('Dune');
    expect(html).toContain('Frank Herbert');
    expect(html).toContain('src="/api/books/1/cover?size=thumb"');
    expect(html).toContain('Good Omens');
    expect(html).toContain('Terry Pratchett, Neil Gaiman');
    expect(html).not.toContain('Project Hail Mary');
  });

  it('renders selected audiobook genre items filtered to audiobook format', () => {
    const html = renderToStaticMarkup(
      <LibraryGenresPanel
        format="audiobook"
        genres={SAMPLE_GENRES}
        loading={false}
        error={null}
        selectedGenre="Science Fiction"
        items={SAMPLE_GENRE_ITEMS}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    expect(html).toContain('Back to Genres');
    expect(html).toContain('Project Hail Mary');
    expect(html).toContain('Andy Weir');
    expect(html).toContain('src="/api/audiobooks/ab-1/cover"');
    expect(html).not.toContain('Good Omens');
  });

  it('renders loading and empty states for genres and selected genre items', () => {
    const loadingGenres = renderToStaticMarkup(
      <LibraryGenresPanel
        format="ebook"
        genres={[]}
        loading={true}
        error={null}
        selectedGenre={null}
        items={[]}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(loadingGenres).toContain('Loading genres…');

    const emptyGenres = renderToStaticMarkup(
      <LibraryGenresPanel
        format="audiobook"
        genres={[]}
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
    expect(emptyGenres).toContain('No audiobook genres indexed yet.');

    const loadingItems = renderToStaticMarkup(
      <LibraryGenresPanel
        format="ebook"
        genres={SAMPLE_GENRES}
        loading={false}
        error={null}
        selectedGenre="Fantasy"
        items={[]}
        itemsLoading={true}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(loadingItems).toContain('Loading Fantasy…');
    expect(loadingItems).toContain('Back to Genres');

    const emptyItems = renderToStaticMarkup(
      <LibraryGenresPanel
        format="ebook"
        genres={SAMPLE_GENRES}
        loading={false}
        error={null}
        selectedGenre="Fantasy"
        items={[]}
        itemsLoading={false}
        itemsError={null}
        onSelectGenre={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(emptyItems).toContain('No books found in Fantasy.');
  });
});

describe('BookDetailModal and AudiobookDetailModal surfaced pairing flags', () => {
  it('BookDetailModal prefers book.hasAudiobook = true without consulting libraryFormats', () => {
    const html = renderToStaticMarkup(
      <BookDetailModal
        book={{ ...SAMPLE_BOOK, hasAudiobook: true }}
        onClose={vi.fn()}
        csrfToken="csrf-1"
      />,
    );

    expect(html).not.toContain('In audiobook library');
    expect(html).not.toContain('Request audiobook');
  });

  it('BookDetailModal ignores fallback audiobookLookupPending when book.hasAudiobook is defined', () => {
    const html = renderToStaticMarkup(
      <BookDetailModal
        book={{ ...SAMPLE_BOOK, hasAudiobook: false }}
        onClose={vi.fn()}
        csrfToken="csrf-1"
        hasAudiobook={true}
        audiobookLookupPending={true}
      />,
    );

    expect(html).toContain('Request audiobook');
    expect(html).not.toContain('In audiobook library');
  });

  it('AudiobookDetailModal prefers item.hasEbook = true without consulting libraryFormats', () => {
    const html = renderToStaticMarkup(
      <AudiobookDetailModal
        item={{ ...SAMPLE_AUDIOBOOK, hasEbook: true }}
        onClose={vi.fn()}
        csrfToken="csrf-1"
      />,
    );

    expect(html).not.toContain('In ebook library');
    expect(html).not.toContain('Request ebook');
  });

  it('AudiobookDetailModal ignores fallback ebookLookupPending when item.hasEbook is defined', () => {
    const html = renderToStaticMarkup(
      <AudiobookDetailModal
        item={{ ...SAMPLE_AUDIOBOOK, hasEbook: false }}
        onClose={vi.fn()}
        csrfToken="csrf-1"
        hasEbook={true}
        ebookLookupPending={true}
      />,
    );

    expect(html).toContain('Request ebook');
    expect(html).not.toContain('In ebook library');
  });
});
