import type { ComicBook, ComicSeries } from '@homelobby/shared';
import type { KavitaBook, KavitaClient, KavitaSeries } from '../../providers/kavita.js';
import type { ComicDetailPage, ComicSource } from './types.js';

export const KAVITA_COMIC_SOURCE_ID = 'kavita';

function seriesBase(sourceId: string, seriesId: string): string {
  return `/api/comics/${sourceId}/${encodeURIComponent(seriesId)}`;
}

function toComicSeries(sourceId: string, series: KavitaSeries): ComicSeries {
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

function toComicBook(sourceId: string, seriesId: string, book: KavitaBook): ComicBook {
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

/** Kavita as one more comics source; every call goes through the existing client. */
export function createKavitaComicSource(client: KavitaClient): ComicSource {
  const sourceId = KAVITA_COMIC_SOURCE_ID;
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
      const items = await client.listRecentlyAddedSeries(limit);
      return items.map((s) => toComicSeries(sourceId, s));
    },
    async get(seriesId, window): Promise<ComicDetailPage | null> {
      const series = await client.getSeries(seriesId);
      if (!series) return null;
      // Kavita returns a series' whole volume/chapter tree in one call; slice the requested window.
      const books = (await client.listBooks(seriesId)) ?? [];
      const slice = books.slice(window.offset, window.offset + window.limit);
      return {
        series: toComicSeries(sourceId, { ...series, bookCount: books.length }),
        books: slice.map((b) => toComicBook(sourceId, seriesId, b)),
        totalBooks: books.length,
        hasMore: window.offset + slice.length < books.length,
      };
    },
    fetchSeriesCover: (seriesId) => client.fetchSeriesCover(seriesId),
    fetchBookCover: (_seriesId, bookId) => client.fetchBookCover(bookId),
    fetchBookDownload: (_seriesId, bookId, options) =>
      client.fetchBookFile(bookId, { signal: options.signal }),
  };
}
