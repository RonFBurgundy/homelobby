import { z } from 'zod';
import { openUpstreamDownload, type UpstreamDownloadPayload } from './downloadStream.js';
import { stripHtml } from './audiobookshelfPodcasts.js';

/**
 * Komga client (also serves Booklore's Komga-compatible API when it accepts the same key). One
 * user-scoped API key (`X-API-Key`); for a read-only setup give that user only the FILE_DOWNLOAD role.
 * Every response is parsed through a whitelist schema: upstream fields such as the filesystem
 * `url`, file hashes and lock flags never leave this file.
 */

const API_TIMEOUT_MS = 15_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_PAGE_SIZE = 100;

const IdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

const LibrarySchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
});

const SeriesSchema = z.object({
  id: IdSchema,
  libraryId: IdSchema.optional(),
  name: z.string().optional(),
  created: z.string().optional(),
  booksCount: z.number().int().nonnegative().optional(),
  metadata: z
    .object({
      title: z.string().optional(),
      status: z.string().optional(),
      summary: z.string().optional(),
      publisher: z.string().optional(),
      genres: z.array(z.string()).optional(),
    })
    .optional(),
  booksMetadata: z
    .object({
      authors: z.array(z.object({ name: z.string().optional() })).optional(),
    })
    .optional(),
});

const BookSchema = z.object({
  id: IdSchema,
  seriesId: IdSchema.optional(),
  name: z.string().optional(),
  number: z.number().optional(),
  sizeBytes: z.number().nonnegative().optional(),
  media: z
    .object({
      mediaType: z.string().optional(),
      mediaProfile: z.string().optional(),
      pagesCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
  metadata: z
    .object({
      title: z.string().optional(),
      number: z.string().optional(),
    })
    .optional(),
});

/** Spring `Page` envelope; only `content` and `last` are read. */
function pageOf<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    content: z.array(item),
    last: z.boolean().optional(),
    totalElements: z.number().int().nonnegative().optional(),
  });
}

export interface KomgaLibrary {
  readonly id: string;
  readonly name: string;
}

export interface KomgaSeries {
  readonly id: string;
  readonly libraryId: string | null;
  readonly title: string;
  readonly summary: string | null;
  readonly publisher: string | null;
  readonly status: string | null;
  readonly genres: string[];
  readonly authors: string[];
  readonly bookCount: number;
  readonly createdAt?: string;
}

export interface KomgaBook {
  readonly id: string;
  readonly seriesId: string | null;
  readonly title: string;
  readonly number: string | null;
  readonly pageCount: number | null;
  readonly sizeBytes: number | null;
  /** Short file kind such as `CBZ`, `CBR`, `EPUB` or `PDF`; null when Komga does not say. */
  readonly fileType: string | null;
}

export interface KomgaPage<T> {
  readonly items: T[];
  readonly hasMore: boolean;
  readonly total: number | null;
}

export interface KomgaCover {
  readonly buffer: Buffer;
  readonly contentType: string;
}

export type KomgaSeriesSort = 'title' | 'recent';

export interface KomgaListSeriesParams {
  readonly q?: string;
  readonly libraryId?: string;
  readonly sort?: KomgaSeriesSort;
  /** Zero-based page index. */
  readonly page: number;
  readonly size: number;
}

export interface KomgaListBooksParams {
  readonly page: number;
  readonly size: number;
}

export interface KomgaClient {
  readonly isConfigured: boolean;
  listLibraries(): Promise<KomgaLibrary[]>;
  listSeries(params: KomgaListSeriesParams): Promise<KomgaPage<KomgaSeries>>;
  /** Null when the series does not exist (or the key's user cannot see its library). */
  getSeries(seriesId: string): Promise<KomgaSeries | null>;
  listBooks(seriesId: string, params: KomgaListBooksParams): Promise<KomgaPage<KomgaBook>>;
  getBook(bookId: string): Promise<KomgaBook | null>;
  fetchSeriesThumbnail(seriesId: string): Promise<KomgaCover | null>;
  fetchBookThumbnail(bookId: string): Promise<KomgaCover | null>;
  fetchBookFile(bookId: string, options: { readonly signal?: AbortSignal }): Promise<UpstreamDownloadPayload | null>;
  /** True when the unauthenticated claim endpoint answers. */
  health(): Promise<boolean>;
}

/** An upstream failure. The message never carries the URL, the key or the upstream body. */
export class KomgaError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'KomgaError';
    this.status = status;
  }
}

export interface CreateKomgaClientOptions {
  /** Already SSRF-validated, no trailing slash; '' means not configured. May include a path (Booklore: `/komga`). */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

function trimmed(value: string | undefined): string | null {
  const text = value?.trim();
  return text && text.length > 0 ? text : null;
}

function parseIsoDate(value: string | undefined): string | null {
  const text = trimmed(value);
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function fileTypeOf(media: z.infer<typeof BookSchema>['media']): string | null {
  const mediaType = media?.mediaType?.toLowerCase() ?? '';
  const profile = media?.mediaProfile?.toUpperCase() ?? '';
  if (mediaType.includes('epub') || profile === 'EPUB') return 'EPUB';
  if (mediaType.includes('pdf') || profile === 'PDF') return 'PDF';
  if (mediaType.includes('rar')) return 'CBR';
  if (mediaType.includes('zip')) return 'CBZ';
  if (mediaType.includes('7z')) return 'CB7';
  return null;
}

export function toKomgaSeries(raw: z.infer<typeof SeriesSchema>): KomgaSeries | null {
  const title = trimmed(raw.metadata?.title) ?? trimmed(raw.name);
  if (!title) return null;
  const authors: string[] = [];
  for (const author of raw.booksMetadata?.authors ?? []) {
    const name = trimmed(author.name);
    if (name && !authors.includes(name)) authors.push(name);
  }
  const genres = (raw.metadata?.genres ?? [])
    .map((genre) => genre.trim())
    .filter((genre) => genre.length > 0);
  const createdAt = parseIsoDate(raw.created);
  return {
    id: raw.id,
    libraryId: raw.libraryId ?? null,
    title,
    summary: stripHtml(raw.metadata?.summary),
    publisher: trimmed(raw.metadata?.publisher),
    status: trimmed(raw.metadata?.status),
    genres,
    authors,
    bookCount: raw.booksCount ?? 0,
    ...(createdAt !== null ? { createdAt } : {}),
  };
}

export function toKomgaBook(raw: z.infer<typeof BookSchema>): KomgaBook | null {
  const title = trimmed(raw.metadata?.title) ?? trimmed(raw.name);
  if (!title) return null;
  const number =
    trimmed(raw.metadata?.number) ?? (raw.number !== undefined ? String(raw.number) : null);
  return {
    id: raw.id,
    seriesId: raw.seriesId ?? null,
    title,
    number,
    pageCount: raw.media?.pagesCount ?? null,
    sizeBytes: raw.sizeBytes !== undefined ? Math.trunc(raw.sizeBytes) : null,
    fileType: fileTypeOf(raw.media),
  };
}

export function createKomgaClient(options: CreateKomgaClientOptions): KomgaClient {
  const { baseUrl, apiKey } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const isConfigured = baseUrl !== '' && apiKey !== '';

  function ensureConfigured(): void {
    if (!isConfigured) throw new KomgaError('Komga is not configured');
  }

  async function call(
    method: 'GET' | 'POST',
    path: string,
    init: { readonly query?: Record<string, string>; readonly body?: unknown; readonly accept?: string } = {},
  ): Promise<Response> {
    ensureConfigured();
    const target = new URL(`${baseUrl}${path}`);
    for (const [key, value] of Object.entries(init.query ?? {})) {
      target.searchParams.set(key, value);
    }
    const headers: Record<string, string> = {
      Accept: init.accept ?? 'application/json',
      'X-API-Key': apiKey,
    };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await fetchImpl(target.toString(), {
        method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
    } catch (err) {
      // The fetch error can quote the URL; keep only its category.
      throw new KomgaError(`Komga request failed (${err instanceof Error ? err.name : 'network error'})`);
    }
  }

  /** Parses a JSON response; `null` for 404 so callers can map "gone" to a not-found result. */
  async function readJson<T>(
    response: Response,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    allowNotFound = false,
  ): Promise<T | null> {
    if (response.status === 404 && allowNotFound) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new KomgaError(`Komga returned HTTP ${response.status}`, response.status);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new KomgaError('Komga returned a non-JSON response', response.status);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new KomgaError('Komga returned an unexpected payload', response.status);
    }
    return parsed.data;
  }

  async function readCover(response: Response): Promise<KomgaCover | null> {
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new KomgaError(`Komga cover responded with HTTP ${response.status}`, response.status);
    }
    const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(declared) && declared > MAX_COVER_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new KomgaError('Komga cover exceeds the maximum allowed size');
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_COVER_BYTES) {
      throw new KomgaError('Komga cover exceeds the maximum allowed size');
    }
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
    return { buffer, contentType };
  }

  function mapPage<R, T>(
    page: { content: R[]; last?: boolean | undefined; totalElements?: number | undefined },
    map: (row: R) => T | null,
  ): KomgaPage<T> {
    const items: T[] = [];
    for (const row of page.content) {
      const mapped = map(row);
      if (mapped) items.push(mapped);
    }
    return { items, hasMore: page.last === false, total: page.totalElements ?? null };
  }

  return {
    isConfigured,

    async listLibraries() {
      const rows = await readJson(await call('GET', '/api/v1/libraries'), z.array(LibrarySchema));
      return (rows ?? []).map((row) => ({ id: row.id, name: row.name }));
    },

    async listSeries(params) {
      const body: Record<string, unknown> = {};
      if (params.libraryId) {
        body['condition'] = { libraryId: { operator: 'is', value: params.libraryId } };
      }
      const q = params.q?.trim();
      if (q) body['fullTextSearch'] = q;
      const response = await call('POST', '/api/v1/series/list', {
        query: {
          page: String(clamp(params.page, 0, 10_000)),
          size: String(clamp(params.size, 1, MAX_PAGE_SIZE)),
          sort: params.sort === 'recent' ? 'createdDate,desc' : 'metadata.titleSort,asc',
        },
        body,
      });
      const page = await readJson(response, pageOf(SeriesSchema));
      return page ? mapPage(page, toKomgaSeries) : { items: [], hasMore: false, total: 0 };
    },

    async getSeries(seriesId) {
      const response = await call('GET', `/api/v1/series/${encodeURIComponent(seriesId)}`);
      const raw = await readJson(response, SeriesSchema, true);
      return raw ? toKomgaSeries(raw) : null;
    },

    async listBooks(seriesId, params) {
      const response = await call('GET', `/api/v1/series/${encodeURIComponent(seriesId)}/books`, {
        query: {
          page: String(clamp(params.page, 0, 10_000)),
          size: String(clamp(params.size, 1, MAX_PAGE_SIZE)),
          sort: 'metadata.numberSort,asc',
        },
      });
      const page = await readJson(response, pageOf(BookSchema), true);
      return page ? mapPage(page, toKomgaBook) : { items: [], hasMore: false, total: 0 };
    },

    async getBook(bookId) {
      const response = await call('GET', `/api/v1/books/${encodeURIComponent(bookId)}`);
      const raw = await readJson(response, BookSchema, true);
      return raw ? toKomgaBook(raw) : null;
    },

    async fetchSeriesThumbnail(seriesId) {
      return readCover(
        await call('GET', `/api/v1/series/${encodeURIComponent(seriesId)}/thumbnail`, { accept: 'image/*' }),
      );
    },

    async fetchBookThumbnail(bookId) {
      return readCover(
        await call('GET', `/api/v1/books/${encodeURIComponent(bookId)}/thumbnail`, { accept: 'image/*' }),
      );
    },

    async fetchBookFile(bookId, { signal }) {
      ensureConfigured();
      return openUpstreamDownload({
        fetchImpl,
        url: `${baseUrl}/api/v1/books/${encodeURIComponent(bookId)}/file`,
        headers: { 'X-API-Key': apiKey },
        label: 'Komga',
        fallbackFilename: `comic-${bookId}`,
        signal,
      });
    },

    async health() {
      if (!isConfigured) return false;
      try {
        const response = await call('GET', '/api/v1/claim');
        await response.body?.cancel().catch(() => undefined);
        return response.ok;
      } catch (err) {
        if (err instanceof KomgaError) return false;
        throw err;
      }
    },
  };
}
