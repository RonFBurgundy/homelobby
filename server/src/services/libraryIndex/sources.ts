import type { AudiobookshelfClient, BookLibraryProvider } from '../../providers/index.js';
import type { LibraryTitle, LibraryTitleSource } from './types.js';

/** Safety caps so a misbehaving upstream (endless pages) cannot loop forever. */
export const CALIBRE_MAX_PAGES = 2000;
export const AUDIOBOOKSHELF_MAX_PAGES = 500;
export const AUDIOBOOKSHELF_PAGE_SIZE = 100;

export interface PagingLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export function createCalibreWebTitleSource(
  bookLibrary: BookLibraryProvider,
  logger?: PagingLogger,
  maxPages: number = CALIBRE_MAX_PAGES,
): LibraryTitleSource {
  return {
    id: 'calibre-web',
    format: 'ebook',
    isConfigured: () => bookLibrary.isConfigured === true,
    async *listAllTitles(): AsyncGenerator<LibraryTitle> {
      let offset = 0;
      for (let page = 0; page < maxPages; page += 1) {
        const res = await bookLibrary.listBooks({ feed: 'all', offset });
        for (const book of res.books) {
          yield {
            externalId: String(book.id),
            title: book.title,
            authors: book.authors,
            genres: book.categories,
            coverUrl: book.hasCover ? `/api/books/${book.id}/cover` : null,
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
          };
        }
        if (!res.hasMore) return;
      }
      logger?.warn({ source: 'audiobookshelf', maxPages }, 'Library index hit the page cap; index may be partial');
    },
  };
}
