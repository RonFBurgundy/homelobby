import type { BookLibraryProvider } from '../../providers/index.js';
import type { EbookLibrarySource } from './types.js';

export const CALIBRE_WEB_EBOOK_SOURCE_ID = 'calibre-web';

/** Pure delegation: the Calibre-Web client already speaks the source contract. */
export function createCalibreWebEbookSource(client: BookLibraryProvider): EbookLibrarySource {
  const { listCollections, listCollectionBooks } = client;
  return {
    sourceId: CALIBRE_WEB_EBOOK_SOURCE_ID,
    label: 'Calibre-Web',
    isAvailable: () => client.isConfigured,
    listBooks: (params) => client.listBooks(params),
    ...(listCollections ? { listCollections: () => listCollections.call(client) } : {}),
    ...(listCollectionBooks
      ? { listCollectionBooks: (kind, id, offset) => listCollectionBooks.call(client, kind, id, offset) }
      : {}),
    fetchCover: (bookId, size) => client.fetchCover(bookId, size),
    fetchDownload: (bookId, format) => client.fetchDownload(bookId, format),
  };
}
