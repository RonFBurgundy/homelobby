import type {
  AudiobookCollectionsResponse,
  AudiobooksResponse,
  BookCollectionKind,
  BookCollectionsResponse,
  BookFormat,
  BooksListResponse,
} from '@homelobby/shared';
import type {
  AudiobookCoverPayload,
  AudiobookDownloadStreamPayload,
  AudiobookItemsPage,
  AudiobookItemsPageParams,
  BookCoverPayload,
  BookCoverSize,
  BookDownloadPayload,
  ListAudiobooksParams,
  ListBooksParams,
} from '../../providers/index.js';

/** A source registry for one kind of library; the routes render whatever is registered. */
export interface LibrarySourceRegistry<S extends { readonly sourceId: string }> {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: S): void;
  get(sourceId: string): S | undefined;
  list(): S[];
  /** The first available source in registration order. */
  active(): S | undefined;
}

/** One ebook library backend (Calibre-Web, ...). Book ids are the library's own numeric ids. */
export interface EbookLibrarySource {
  /** Lowercase slug. */
  readonly sourceId: string;
  readonly label: string;
  /** True when the integration is set up. */
  isAvailable(): boolean;
  listBooks(params: ListBooksParams): Promise<BooksListResponse>;
  listCollections?(): Promise<BookCollectionsResponse>;
  listCollectionBooks?(
    kind: BookCollectionKind,
    id: string,
    offset?: number,
  ): Promise<BooksListResponse>;
  fetchCover(bookId: number, size?: BookCoverSize): Promise<BookCoverPayload | null>;
  fetchDownload(bookId: number, format: BookFormat): Promise<BookDownloadPayload | null>;
}

/** One audiobook library backend (Audiobookshelf, ...). */
export interface AudiobookLibrarySource {
  readonly sourceId: string;
  readonly label: string;
  isAvailable(): boolean;
  listAudiobooks(params?: ListAudiobooksParams): Promise<AudiobooksResponse>;
  /** Pages through the whole library. */
  listItemsPage?(params: AudiobookItemsPageParams): Promise<AudiobookItemsPage>;
  listCollections?(): Promise<AudiobookCollectionsResponse>;
  fetchCover(itemId: string): Promise<AudiobookCoverPayload | null>;
  fetchDownloadStream(
    itemId: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<AudiobookDownloadStreamPayload | null>;
}

export type EbookLibrarySourceRegistry = LibrarySourceRegistry<EbookLibrarySource>;
export type AudiobookLibrarySourceRegistry = LibrarySourceRegistry<AudiobookLibrarySource>;
