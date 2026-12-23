import { z } from 'zod';
import { openUpstreamDownload, type UpstreamDownloadPayload } from './downloadStream.js';
import { stripHtml } from './audiobookshelfPodcasts.js';

/**
 * Kavita client (0.9.x), read-only. Authentication is one user-scoped "Auth Key" sent in the
 * `x-api-key` header (User Settings > Manage Auth Keys); the key is never put in a URL, because
 * Kavita also accepts it as a query parameter or an OPDS path segment and those leak into logs.
 * For a read-only setup give that user only the Login and Download roles. Every response is parsed
 * through a whitelist schema: upstream fields such as `folderPath`, `lowestFolderPath` and file
 * `filePath` never leave this file.
 */

const API_TIMEOUT_MS = 15_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_PAGE_SIZE = 100;
/** Kavita's sentinel for "no number" (a volume with no chapter number, or a loose chapter). */
const NO_NUMBER = -100_000;
/** `SeriesFilterV2` enum values, verified against Kavita 0.9.2. */
const FIELD_SERIES_NAME = 1;
const FIELD_LIBRARIES = 19;
const COMPARISON_EQUAL = 0;
const COMPARISON_MATCHES = 7;
const COMBINATION_AND = 1;
const SORT_FIELD_SORT_NAME = 1;

/** Kavita ids are integers; they travel through HomeLobby as digit strings. */
const IdNumberSchema = z.number().int().nonnegative();
const DIGITS = /^\d{1,12}$/;

const NamedSchema = z.object({ name: z.string().optional() });

const LibrarySchema = z.object({
  id: IdNumberSchema,
  name: z.string().min(1),
});

const SeriesSchema = z.object({
  id: IdNumberSchema,
  name: z.string().optional(),
  originalName: z.string().optional(),
  libraryId: IdNumberSchema.optional(),
  created: z.string().optional(),
});

const SeriesMetadataSchema = z.object({
  summary: z.string().nullish(),
  genres: z.array(z.object({ title: z.string().optional() })).optional(),
  writers: z.array(NamedSchema).optional(),
  publishers: z.array(NamedSchema).optional(),
  publicationStatus: z.number().int().optional(),
});

const FileSchema = z.object({
  pages: z.number().int().nonnegative().optional(),
  bytes: z.number().nonnegative().optional(),
  extension: z.string().nullish(),
});

const ChapterSchema = z.object({
  id: IdNumberSchema,
  range: z.string().nullish(),
  number: z.string().nullish(),
  minNumber: z.number().optional(),
  title: z.string().nullish(),
  titleName: z.string().nullish(),
  pages: z.number().int().nonnegative().optional(),
  isSpecial: z.boolean().optional(),
  files: z.array(FileSchema).optional(),
});

const VolumeSchema = z.object({
  id: IdNumberSchema,
  name: z.string().nullish(),
  number: z.number().optional(),
  minNumber: z.number().optional(),
  chapters: z.array(ChapterSchema).optional(),
});

const SeriesDetailSchema = z.object({
  specials: z.array(ChapterSchema).optional(),
  chapters: z.array(ChapterSchema).optional(),
  storylineChapters: z.array(ChapterSchema).optional(),
  volumes: z.array(VolumeSchema).optional(),
});

/** `Pagination` response header: `{"currentPage":1,"itemsPerPage":10,"totalItems":1,"totalPages":1}`. */
const PaginationHeaderSchema = z.object({
  currentPage: z.number().int().nonnegative(),
  totalItems: z.number().int().nonnegative().optional(),
  totalPages: z.number().int().nonnegative(),
});

export interface KavitaLibrary {
  readonly id: string;
  readonly name: string;
}

export interface KavitaSeries {
  readonly id: string;
  readonly libraryId: string | null;
  readonly title: string;
  readonly summary: string | null;
  readonly publisher: string | null;
  readonly status: string | null;
  readonly genres: string[];
  readonly authors: string[];
  /** Zero in list results (Kavita does not report it there); filled from the series detail. */
  readonly bookCount: number;
  readonly createdAt?: string;
}

export interface KavitaBook {
  readonly id: string;
  readonly title: string;
  readonly number: string | null;
  readonly pageCount: number | null;
  readonly sizeBytes: number | null;
  /** Short file kind such as `CBZ`, `CBR`, `EPUB` or `PDF`; null when Kavita does not say. */
  readonly fileType: string | null;
}

export interface KavitaPage<T> {
  readonly items: T[];
  readonly hasMore: boolean;
  readonly total: number | null;
}

export interface KavitaCover {
  readonly buffer: Buffer;
  readonly contentType: string;
}

export interface KavitaListSeriesParams {
  readonly q?: string;
  readonly libraryId?: string;
  /** Zero-based page index (Kavita itself counts from 1). */
  readonly page: number;
  readonly size: number;
}

export interface KavitaClient {
  readonly isConfigured: boolean;
  listLibraries(): Promise<KavitaLibrary[]>;
  listSeries(params: KavitaListSeriesParams): Promise<KavitaPage<KavitaSeries>>;
  listRecentlyAddedSeries(limit: number): Promise<KavitaSeries[]>;
  /** Null when the series does not exist (or the key's user cannot see its library). */
  getSeries(seriesId: string): Promise<KavitaSeries | null>;
  /** Every book (volume or chapter file group) of a series in reading order; null when it is gone. */
  listBooks(seriesId: string): Promise<KavitaBook[] | null>;
  fetchSeriesCover(seriesId: string): Promise<KavitaCover | null>;
  fetchBookCover(bookId: string): Promise<KavitaCover | null>;
  fetchBookFile(bookId: string, options: { readonly signal?: AbortSignal }): Promise<UpstreamDownloadPayload | null>;
  /** True when the unauthenticated health endpoint answers. */
  health(): Promise<boolean>;
}

/** An upstream failure. The message never carries the URL, the key or the upstream body. */
export class KavitaError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'KavitaError';
    this.status = status;
  }
}

export interface CreateKavitaClientOptions {
  /** Already SSRF-validated, no trailing slash; '' means not configured. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

function trimmed(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text && text.length > 0 ? text : null;
}

function uniqueNames(values: ReadonlyArray<string | undefined>): string[] {
  const out: string[] = [];
  for (const value of values) {
    const name = trimmed(value);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

const PUBLICATION_STATUS: Readonly<Record<number, string>> = {
  0: 'ONGOING',
  1: 'HIATUS',
  2: 'COMPLETED',
  3: 'CANCELLED',
  4: 'ENDED',
};

const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  cbz: 'CBZ',
  zip: 'CBZ',
  cbr: 'CBR',
  rar: 'CBR',
  cb7: 'CB7',
  '7z': 'CB7',
  epub: 'EPUB',
  pdf: 'PDF',
};

function fileTypeOf(extension: string | null | undefined): string | null {
  const ext = extension?.trim().replace(/^\./, '').toLowerCase();
  if (!ext) return null;
  return EXTENSION_TYPES[ext] ?? (/^[a-z0-9]{1,5}$/.test(ext) ? ext.toUpperCase() : null);
}

function parseIsoDate(value: string | undefined): string | null {
  const text = trimmed(value);
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function toKavitaSeries(
  raw: z.infer<typeof SeriesSchema>,
  metadata?: z.infer<typeof SeriesMetadataSchema>,
  bookCount = 0,
): KavitaSeries | null {
  const title = trimmed(raw.name) ?? trimmed(raw.originalName);
  if (!title) return null;
  const status = metadata?.publicationStatus;
  const createdAt = parseIsoDate(raw.created);
  return {
    id: String(raw.id),
    libraryId: raw.libraryId !== undefined ? String(raw.libraryId) : null,
    title,
    summary: stripHtml(metadata?.summary ?? undefined),
    publisher: uniqueNames((metadata?.publishers ?? []).map((p) => p.name))[0] ?? null,
    status: status !== undefined ? (PUBLICATION_STATUS[status] ?? null) : null,
    genres: uniqueNames((metadata?.genres ?? []).map((g) => g.title)),
    authors: uniqueNames((metadata?.writers ?? []).map((w) => w.name)),
    bookCount,
    ...(createdAt !== null ? { createdAt } : {}),
  };
}

function isNoNumber(value: number | undefined): boolean {
  return value !== undefined && value <= NO_NUMBER + 1;
}

/** One reading-order entry per chapter (each chapter is the downloadable unit in Kavita). */
function toKavitaBook(
  chapter: z.infer<typeof ChapterSchema>,
  volume: z.infer<typeof VolumeSchema> | null,
): KavitaBook {
  const files = chapter.files ?? [];
  const volumeOnly = isNoNumber(chapter.minNumber) || chapter.number === String(NO_NUMBER);
  const volumeNumber = volume && !isNoNumber(volume.minNumber ?? volume.number) ? volume.number : undefined;
  let title: string | null = null;
  let number: string | null = null;
  if (volumeOnly) {
    title = trimmed(volume?.name) ?? (volumeNumber !== undefined ? `Volume ${volumeNumber}` : null);
    number = volumeNumber !== undefined ? String(volumeNumber) : null;
  } else {
    number = trimmed(chapter.number) ?? trimmed(chapter.range);
    title = trimmed(chapter.title) ?? trimmed(chapter.titleName) ?? (number ? `Chapter ${number}` : null);
  }
  const bytes = files.reduce((sum, file) => sum + (file.bytes ?? 0), 0);
  const filePages = files.reduce((sum, file) => sum + (file.pages ?? 0), 0);
  return {
    id: String(chapter.id),
    title: title ?? `Book ${chapter.id}`,
    number,
    pageCount: chapter.pages ?? (filePages > 0 ? filePages : null),
    sizeBytes: files.length > 0 ? Math.trunc(bytes) : null,
    fileType: fileTypeOf(files[0]?.extension),
  };
}

/** Volumes first (by number), then loose chapters and specials; each chapter once. */
export function flattenKavitaDetail(detail: z.infer<typeof SeriesDetailSchema>): KavitaBook[] {
  const seen = new Set<number>();
  const books: KavitaBook[] = [];
  const add = (chapter: z.infer<typeof ChapterSchema>, volume: z.infer<typeof VolumeSchema> | null) => {
    if (seen.has(chapter.id)) return;
    seen.add(chapter.id);
    books.push(toKavitaBook(chapter, volume));
  };
  const volumes = [...(detail.volumes ?? [])].sort(
    (a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER),
  );
  for (const volume of volumes) {
    if (isNoNumber(volume.minNumber ?? volume.number)) continue; // The loose-chapter pseudo volume.
    for (const chapter of volume.chapters ?? []) add(chapter, volume);
  }
  for (const chapter of detail.storylineChapters ?? []) add(chapter, null);
  for (const chapter of detail.chapters ?? []) add(chapter, null);
  for (const volume of volumes) {
    if (!isNoNumber(volume.minNumber ?? volume.number)) continue;
    for (const chapter of volume.chapters ?? []) add(chapter, null);
  }
  for (const chapter of detail.specials ?? []) add(chapter, null);
  return books;
}

function parsePagination(response: Response): z.infer<typeof PaginationHeaderSchema> | null {
  const raw = response.headers.get('pagination');
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    // A malformed header is not fatal: callers fall back to "a full page means more".
    return null;
  }
  const parsed = PaginationHeaderSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function createKavitaClient(options: CreateKavitaClientOptions): KavitaClient {
  const { baseUrl, apiKey } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const isConfigured = baseUrl !== '' && apiKey !== '';

  function ensureConfigured(): void {
    if (!isConfigured) throw new KavitaError('Kavita is not configured');
  }

  async function call(
    method: 'GET' | 'POST',
    path: string,
    init: { readonly query?: Record<string, string>; readonly body?: unknown; readonly accept?: string; readonly auth?: boolean } = {},
  ): Promise<Response> {
    ensureConfigured();
    const target = new URL(`${baseUrl}${path}`);
    for (const [key, value] of Object.entries(init.query ?? {})) {
      target.searchParams.set(key, value);
    }
    const headers: Record<string, string> = { Accept: init.accept ?? 'application/json' };
    if (init.auth !== false) headers['x-api-key'] = apiKey;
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
      throw new KavitaError(`Kavita request failed (${err instanceof Error ? err.name : 'network error'})`);
    }
  }

  async function release(response: Response): Promise<void> {
    await response.body?.cancel().catch(() => undefined);
  }

  /** Parses a JSON response; `null` for 404 so callers can map "gone" to a not-found result. */
  async function readJson<T>(
    response: Response,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    allowNotFound = false,
  ): Promise<T | null> {
    if (response.status === 404 && allowNotFound) {
      await release(response);
      return null;
    }
    if (!response.ok) {
      await release(response);
      throw new KavitaError(`Kavita returned HTTP ${response.status}`, response.status);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new KavitaError('Kavita returned a non-JSON response', response.status);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new KavitaError('Kavita returned an unexpected payload', response.status);
    }
    return parsed.data;
  }

  async function readCover(response: Response): Promise<KavitaCover | null> {
    if (response.status === 404) {
      await release(response);
      return null;
    }
    if (!response.ok) {
      await release(response);
      throw new KavitaError(`Kavita cover responded with HTTP ${response.status}`, response.status);
    }
    const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(declared) && declared > MAX_COVER_BYTES) {
      await release(response);
      throw new KavitaError('Kavita cover exceeds the maximum allowed size');
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_COVER_BYTES) {
      throw new KavitaError('Kavita cover exceeds the maximum allowed size');
    }
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png';
    return { buffer, contentType };
  }

  async function seriesMetadata(seriesId: string): Promise<z.infer<typeof SeriesMetadataSchema> | null> {
    const response = await call('GET', '/api/Series/metadata', { query: { seriesId } });
    return readJson(response, SeriesMetadataSchema, true);
  }

  async function seriesDetail(seriesId: string): Promise<z.infer<typeof SeriesDetailSchema> | null> {
    const response = await call('GET', '/api/Series/series-detail', { query: { seriesId } });
    return readJson(response, SeriesDetailSchema, true);
  }

  return {
    isConfigured,

    async listLibraries() {
      const rows = await readJson(await call('GET', '/api/Library/libraries'), z.array(LibrarySchema));
      return (rows ?? []).map((row) => ({ id: String(row.id), name: row.name }));
    },

    async listSeries(params) {
      const size = clamp(params.size, 1, MAX_PAGE_SIZE);
      const statements: Array<Record<string, unknown>> = [];
      if (params.libraryId) {
        if (!DIGITS.test(params.libraryId)) return { items: [], hasMore: false, total: 0 };
        statements.push({ comparison: COMPARISON_EQUAL, field: FIELD_LIBRARIES, value: params.libraryId });
      }
      const q = params.q?.trim();
      if (q) statements.push({ comparison: COMPARISON_MATCHES, field: FIELD_SERIES_NAME, value: q });
      const response = await call('POST', '/api/Series/v2', {
        query: {
          PageNumber: String(clamp(params.page, 0, 10_000) + 1),
          PageSize: String(size),
        },
        body: {
          statements,
          combination: COMBINATION_AND,
          sortOptions: { sortField: SORT_FIELD_SORT_NAME, isAscending: true },
          limitTo: 0,
        },
      });
      const rows = await readJson(response, z.array(SeriesSchema));
      const items: KavitaSeries[] = [];
      for (const row of rows ?? []) {
        const mapped = toKavitaSeries(row);
        if (mapped) items.push(mapped);
      }
      const pagination = parsePagination(response);
      return {
        items,
        hasMore: pagination ? pagination.currentPage < pagination.totalPages : (rows ?? []).length >= size,
        total: pagination?.totalItems ?? null,
      };
    },

    async listRecentlyAddedSeries(limit) {
      const size = clamp(limit, 1, MAX_PAGE_SIZE);
      const response = await call('POST', '/api/Series/recently-added-v2', {
        query: {
          PageNumber: '1',
          PageSize: String(size),
        },
        body: {
          statements: [],
          combination: COMBINATION_AND,
          sortOptions: { sortField: SORT_FIELD_SORT_NAME, isAscending: true },
          limitTo: 0,
        },
      });
      const rows = await readJson(response, z.array(SeriesSchema));
      const items: KavitaSeries[] = [];
      for (const row of rows ?? []) {
        const mapped = toKavitaSeries(row);
        if (mapped) items.push(mapped);
      }
      return items;
    },

    async getSeries(seriesId) {
      if (!DIGITS.test(seriesId)) return null;
      const raw = await readJson(await call('GET', `/api/Series/${seriesId}`), SeriesSchema, true);
      if (!raw) return null;
      const [metadata, detail] = await Promise.all([seriesMetadata(seriesId), seriesDetail(seriesId)]);
      return toKavitaSeries(raw, metadata ?? undefined, detail ? flattenKavitaDetail(detail).length : 0);
    },

    async listBooks(seriesId) {
      if (!DIGITS.test(seriesId)) return null;
      const detail = await seriesDetail(seriesId);
      return detail ? flattenKavitaDetail(detail) : null;
    },

    async fetchSeriesCover(seriesId) {
      if (!DIGITS.test(seriesId)) return null;
      return readCover(await call('GET', '/api/Image/series-cover', { query: { seriesId }, accept: 'image/*' }));
    },

    async fetchBookCover(bookId) {
      if (!DIGITS.test(bookId)) return null;
      return readCover(await call('GET', '/api/Image/chapter-cover', { query: { chapterId: bookId }, accept: 'image/*' }));
    },

    async fetchBookFile(bookId, { signal }) {
      ensureConfigured();
      if (!DIGITS.test(bookId)) return null;
      // Kavita answers 400 (not 404) to a download of a missing chapter, so check it exists first.
      const probe = await call('GET', '/api/Series/chapter', { query: { chapterId: bookId } });
      await release(probe);
      if (probe.status === 404) return null;
      if (!probe.ok) throw new KavitaError(`Kavita returned HTTP ${probe.status}`, probe.status);
      const url = new URL(`${baseUrl}/api/Download/chapter`);
      url.searchParams.set('chapterId', bookId);
      return openUpstreamDownload({
        fetchImpl,
        url: url.toString(),
        headers: { 'x-api-key': apiKey },
        label: 'Kavita',
        fallbackFilename: `comic-${bookId}`,
        signal,
      });
    },

    async health() {
      if (!isConfigured) return false;
      try {
        const response = await call('GET', '/api/health', { auth: false, accept: 'text/plain' });
        await release(response);
        return response.ok;
      } catch (err) {
        if (err instanceof KavitaError) return false;
        throw err;
      }
    },
  };
}
