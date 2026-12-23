import type { AudiobookshelfClient, BookLibraryProvider } from '../../providers/index.js';
import type { ComicSource } from '../comics/types.js';
import type { MusicLibrarySource } from '../musicLibrary/types.js';
import type { LibraryTitle, LibraryTitleSource } from './types.js';

/** Safety caps so a misbehaving upstream (endless pages) cannot loop forever. */
export const CALIBRE_MAX_PAGES = 2000;
export const CALIBRE_MAX_SERIES = 500;
export const CALIBRE_MAX_SERIES_PAGES = 50;
export const AUDIOBOOKSHELF_MAX_PAGES = 500;
export const AUDIOBOOKSHELF_PAGE_SIZE = 100;
export const COMICS_MAX_PAGES = 500;
export const COMICS_PAGE_SIZE = 100;
export const MUSIC_MAX_PAGES = 1000;
export const MUSIC_PAGE_SIZE = 100;

export interface PagingLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

async function buildCalibreSeriesMap(
  bookLibrary: BookLibraryProvider,
  logger: PagingLogger | undefined,
  maxSeries: number,
  maxSeriesPages: number,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const listCollections = bookLibrary.listCollections?.bind(bookLibrary);
  const listCollectionBooks = bookLibrary.listCollectionBooks?.bind(bookLibrary);
  if (!listCollections || !listCollectionBooks) {
    logger?.warn(
      { source: 'calibre-web' },
      'Calibre-Web provider does not expose collection methods; continuing without series index',
    );
    return map;
  }

  let seriesList: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  try {
    const collections = await listCollections();
    seriesList = collections.series;
  } catch (err) {
    logger?.warn(
      { source: 'calibre-web', err: errorMessage(err) },
      'Failed to fetch Calibre-Web series collections; continuing without series index',
    );
    return map;
  }

  const limit = Math.min(seriesList.length, maxSeries);
  if (seriesList.length > maxSeries) {
    logger?.warn(
      { source: 'calibre-web', seriesCount: seriesList.length, maxSeries },
      'Library series index hit the series cap; series index may be partial',
    );
  }

  for (let i = 0; i < limit; i += 1) {
    const series = seriesList[i];
    if (!series) continue;
    const seriesName = series.name.trim();
    if (seriesName.length === 0) continue;

    try {
      let offset = 0;
      let hitPageCap = true;
      for (let page = 0; page < maxSeriesPages; page += 1) {
        const res =
          offset > 0
            ? await listCollectionBooks('series', series.id, offset)
            : await listCollectionBooks('series', series.id);
        for (const book of res.books) {
          const key = String(book.id);
          if (!map.has(key)) {
            map.set(key, seriesName);
          }
        }
        // Stop when the feed ends, or if the upstream fails to advance the cursor.
        if (res.nextOffset === null || res.nextOffset <= offset) {
          hitPageCap = false;
          break;
        }
        offset = res.nextOffset;
      }
      if (hitPageCap && maxSeriesPages > 0) {
        logger?.warn(
          { source: 'calibre-web', seriesId: series.id, maxSeriesPages },
          'Library series index hit the per-series page cap; series may be partial',
        );
      }
    } catch (err) {
      logger?.warn(
        { source: 'calibre-web', seriesId: series.id, err: errorMessage(err) },
        'Failed to fetch Calibre-Web series books; skipping series',
      );
    }
  }

  return map;
}

export function createCalibreWebTitleSource(
  bookLibrary: BookLibraryProvider,
  logger?: PagingLogger,
  maxPages: number = CALIBRE_MAX_PAGES,
  maxSeries: number = CALIBRE_MAX_SERIES,
  maxSeriesPages: number = CALIBRE_MAX_SERIES_PAGES,
): LibraryTitleSource {
  return {
    id: 'calibre-web',
    format: 'ebook',
    isConfigured: () => bookLibrary.isConfigured === true,
    async *listAllTitles(): AsyncGenerator<LibraryTitle> {
      const seriesByBookId = await buildCalibreSeriesMap(
        bookLibrary,
        logger,
        maxSeries,
        maxSeriesPages,
      );
      let offset = 0;
      for (let page = 0; page < maxPages; page += 1) {
        const res = await bookLibrary.listBooks({ feed: 'all', offset });
        for (const book of res.books) {
          const existingSeries = book.seriesName?.trim();
          yield {
            externalId: String(book.id),
            title: book.title,
            authors: book.authors,
            genres: book.categories,
            coverUrl: book.hasCover ? `/api/books/${book.id}/cover` : null,
            seriesName:
              existingSeries && existingSeries.length > 0
                ? existingSeries
                : (seriesByBookId.get(String(book.id)) ?? null),
            record: book,
          };
        }
        // Stop when the feed ends, or if the upstream fails to advance the cursor.
        if (res.nextOffset === null || res.nextOffset <= offset) return;
        offset = res.nextOffset;
      }
      logger?.warn({ source: 'calibre-web', maxPages }, 'Library index hit the page cap; index may be partial');
    },
  };
}

export function createAudiobookshelfTitleSource(
  audiobookshelf: AudiobookshelfClient,
  logger?: PagingLogger,
  maxPages: number = AUDIOBOOKSHELF_MAX_PAGES,
): LibraryTitleSource {
  return {
    id: 'audiobookshelf',
    format: 'audiobook',
    isConfigured: () => audiobookshelf.isConfigured() === true && audiobookshelf.listItemsPage !== undefined,
    async *listAllTitles(): AsyncGenerator<LibraryTitle> {
      const listPage = audiobookshelf.listItemsPage?.bind(audiobookshelf);
      if (!listPage) return;
      for (let page = 0; page < maxPages; page += 1) {
        const res = await listPage({ page, limit: AUDIOBOOKSHELF_PAGE_SIZE });
        for (const item of res.items) {
          yield {
            externalId: item.id,
            title: item.title,
            authors: item.authors,
            genres: item.genres,
            coverUrl: item.coverUrl,
            seriesName: item.seriesName ?? null,
            record: item,
          };
        }
        if (!res.hasMore) return;
      }
      logger?.warn({ source: 'audiobookshelf', maxPages }, 'Library index hit the page cap; index may be partial');
    },
  };
}

/** Any comics source as a library title source: one indexed title per series, in the `comic` format. */
export function createComicTitleSource(
  source: ComicSource,
  logger?: PagingLogger,
  maxPages: number = COMICS_MAX_PAGES,
): LibraryTitleSource {
  return {
    id: source.sourceId,
    format: 'comic',
    isConfigured: () => source.isAvailable(),
    async *listAllTitles(): AsyncGenerator<LibraryTitle> {
      for (let page = 0; page < maxPages; page += 1) {
        const res = await source.list({ q: '', libraryId: null, page, limit: COMICS_PAGE_SIZE });
        for (const series of res.items) {
          yield {
            externalId: series.id,
            title: series.title,
            authors: series.authors,
            genres: series.genres,
            coverUrl: series.coverUrl,
            seriesName: series.title,
          };
        }
        if (!res.hasMore) return;
      }
      logger?.warn({ source: source.sourceId, maxPages }, 'Library index hit the page cap; index may be partial');
    },
  };
}

/**
 * Any music library source as a library title source: one indexed title per album, in the `music`
 * format, authored by its artist. The MusicBrainz release id is indexed too, so an item that
 * carries one matches even when its spelling differs.
 */
export function createMusicLibraryTitleSource(
  source: MusicLibrarySource,
  logger?: PagingLogger,
  maxPages: number = MUSIC_MAX_PAGES,
): LibraryTitleSource {
  return {
    id: source.sourceId,
    format: 'music',
    isConfigured: () => source.isAvailable(),
    async *listAllTitles(): AsyncGenerator<LibraryTitle> {
      for (let page = 0; page < maxPages; page += 1) {
        const res = await source.listAlbums({ q: '', sort: 'name', page, limit: MUSIC_PAGE_SIZE });
        for (const album of res.items) {
          yield {
            externalId: album.id,
            title: album.title,
            authors: album.artist ? [album.artist] : [],
            ...(album.musicBrainzId ? { refs: { musicbrainz: album.musicBrainzId } } : {}),
          };
        }
        if (!res.hasMore) return;
      }
      logger?.warn({ source: source.sourceId, maxPages }, 'Library index hit the page cap; index may be partial');
    },
  };
}
