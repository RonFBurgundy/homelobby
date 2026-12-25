import type {
  ComicBook,
  ComicLibrary,
  ComicSeries,
} from '@homelobby/shared';

export interface ComicCover {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly etag?: string;
  readonly lastModified?: string;
}

export interface ComicBookDownload {
  readonly response: Response;
  readonly filename: string;
  readonly body: ReadableStream<Uint8Array> | null;
}

export interface ComicListPage {
  readonly items: ComicSeries[];
  readonly hasMore: boolean;
}

export interface ComicDetailPage {
  readonly series: ComicSeries;
  /** The requested window of books, in reading order. */
  readonly books: ComicBook[];
  readonly totalBooks: number;
  readonly hasMore: boolean;
}

/**
 * One comics / manga library backend. Sources return HomeLobby-shaped DTOs (route URLs, plain-text
 * summaries, no upstream URLs, tokens or file paths); the routes render whatever is registered.
 */
export interface ComicSource {
  /** Lowercase slug; also the literal path segment in `/api/comics/<sourceId>/...`. */
  readonly sourceId: string;
  /** True when the integration is set up. */
  isAvailable(): boolean;
  listLibraries(): Promise<ComicLibrary[]>;
  list(params: {
    readonly q: string;
    readonly libraryId: string | null;
    readonly page: number;
    readonly limit: number;
  }): Promise<ComicListPage>;
  recent(limit: number): Promise<ComicSeries[]>;
  get(
    seriesId: string,
    window: { readonly offset: number; readonly limit: number },
  ): Promise<ComicDetailPage | null>;
  fetchSeriesCover(seriesId: string): Promise<ComicCover | null>;
  fetchBookCover(seriesId: string, bookId: string): Promise<ComicCover | null>;
  fetchBookDownload(
    seriesId: string,
    bookId: string,
    options: { readonly signal: AbortSignal },
  ): Promise<ComicBookDownload | null>;
}

export interface ComicSourceRegistry {
  register(source: ComicSource): void;
  get(sourceId: string): ComicSource | undefined;
  list(): ComicSource[];
  /** Whether any registered source is available right now (drives the `comics` feature). */
  anyAvailable(): boolean;
}
