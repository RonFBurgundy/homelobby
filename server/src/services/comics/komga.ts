import type { ComicBook, ComicSeries } from '@homelobby/shared';
import type { KomgaBook, KomgaClient, KomgaSeries } from '../../providers/komga.js';
import type { ComicDetailPage, ComicSource } from './types.js';

export const KOMGA_COMIC_SOURCE_ID = 'komga';

/** Books fetched per upstream page when slicing an arbitrary offset window. */
const BOOK_PAGE_SIZE = 100;

function seriesBase(sourceId: string, seriesId: string): string {
  return `/api/comics/${sourceId}/${encodeURIComponent(seriesId)}`;
}

export function toComicSeries(sourceId: string, series: KomgaSeries): ComicSeries {
  return {
    sourceId,
    id: series.id,
    libraryId: series.libraryId,
    title: series.title,
    summary: series.summary,
    publisher: series.publisher,
    status: series.status,
    genres: series.genres,
    authors: series.authors,
    bookCount: series.bookCount,
    coverUrl: `${seriesBase(sourceId, series.id)}/cover`,
    ...(series.createdAt !== undefined ? { createdAt: series.createdAt } : {}),
  };
}

export function toComicBook(sourceId: string, seriesId: string, book: KomgaBook): ComicBook {
  const base = `${seriesBase(sourceId, seriesId)}/books/${encodeURIComponent(book.id)}`;
  const downloadParams = new URLSearchParams({ title: book.title });
  return {
    id: book.id,
    title: book.title,
    number: book.number,
    pageCount: book.pageCount,
    sizeBytes: book.sizeBytes,
    fileType: book.fileType,
    coverUrl: `${base}/cover`,
    downloadUrl: `${base}/download?${downloadParams.toString()}`,
  };
}

/** Komga as the first comics source; every call goes through the existing client. */
export function createKomgaComicSource(client: KomgaClient): ComicSource {
  const sourceId = KOMGA_COMIC_SOURCE_ID;
  return {
    sourceId,
    isAvailable: () => client.isConfigured,
    async listLibraries() {
      const libraries = await client.listLibraries();
      return libraries.map((library) => ({ sourceId, id: library.id, name: library.name }));
    },
    async list({ q, libraryId, page, limit }) {
      const result = await client.listSeries({
        q,
        ...(libraryId ? { libraryId } : {}),
        page,
        size: limit,
      });
      return { items: result.items.map((s) => toComicSeries(sourceId, s)), hasMore: result.hasMore };
    },
    async recent(limit) {
      const result = await client.listSeries({ page: 0, size: limit, sort: 'recent' });
      return result.items.map((s) => toComicSeries(sourceId, s));
    },
    async get(seriesId, window): Promise<ComicDetailPage | null> {
      const series = await client.getSeries(seriesId);
      if (!series) return null;
      // Komga pages by page index; serve the requested offset window from aligned pages.
      const size = Math.min(BOOK_PAGE_SIZE, Math.max(window.limit, 1));
      const firstPage = Math.floor(window.offset / size);
      const skip = window.offset - firstPage * size;
      const first = await client.listBooks(seriesId, { page: firstPage, size });
      let books = first.items;
      let upstreamHasMore = first.hasMore;
      if (skip > 0 && upstreamHasMore) {
        const second = await client.listBooks(seriesId, { page: firstPage + 1, size });
        books = [...books, ...second.items];
        upstreamHasMore = second.hasMore;
      }
      const slice = books.slice(skip, skip + window.limit);
      const consumed = skip + slice.length;
      const hasMore = consumed < books.length || upstreamHasMore;
      return {
        series: toComicSeries(sourceId, series),
        books: slice.map((b) => toComicBook(sourceId, seriesId, b)),
        totalBooks: first.total ?? series.bookCount,
        hasMore,
      };
    },
    fetchSeriesCover: (seriesId) => client.fetchSeriesThumbnail(seriesId),
    fetchBookCover: (_seriesId, bookId) => client.fetchBookThumbnail(bookId),
    fetchBookDownload: (_seriesId, bookId, options) =>
      client.fetchBookFile(bookId, { signal: options.signal }),
  };
}
