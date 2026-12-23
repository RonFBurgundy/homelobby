import type {
  AuthUser,
  BookSearchResponse,
  BookSearchResult,
  BookSearchSort,
  CreateBookRequest,
  ShelfmarkQueueItem,
  ShelfmarkStatusResponse,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { validateServiceUrl } from '../security/ssrf.js';
import {
  pickBestShelfmarkRelease,
  type RawShelfmarkRelease,
} from './shelfmarkMatcher.js';
import type { BookCoverPayload, BookMetadataProvider } from './types.js';

const SEARCH_TIMEOUT_MS = 10_000;
const DEFAULT_RELEASE_SEARCH_TIMEOUT_MS = 60_000;
const RELEASE_SEARCH_TIMEOUT_BUFFER_MS = 5_000;
const MIN_RELEASE_SEARCH_TIMEOUT_MS = 15_000;
const MAX_RELEASE_SEARCH_TIMEOUT_MS = 95_000;
const SHELFMARK_CONFIG_CACHE_TTL_MS = 5 * 60_000;
const SHELFMARK_CONFIG_FAILURE_TTL_MS = 60_000;
const DEFAULT_RELEASE_SOURCE = 'prowlarr';
const SHELFMARK_RELEASE_SOURCE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_COVER_PATH_LENGTH = 1000;
const MAX_STATUS_ITEMS = 50;
const OPEN_LIBRARY_SEARCH_URL = 'https://openlibrary.org/search.json';

const ACTIVE_BUCKETS = ['downloading', 'queued', 'locating', 'resolving'] as const;
const TERMINAL_BUCKETS = ['complete', 'error', 'cancelled'] as const;
const ALL_STATUS_BUCKETS = [...ACTIVE_BUCKETS, ...TERMINAL_BUCKETS] as const;

export type BookMetadataClient = BookMetadataProvider;

/** Upstream Shelfmark request error carrying the HTTP status when one was received. */
export class ShelfmarkRequestError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'ShelfmarkRequestError';
    this.status = status;
  }
}

export interface BookMetadataLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

export interface CreateBookMetadataClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: BookMetadataLogger;
}

interface RawOpenLibraryDoc {
  readonly key?: string;
  readonly title?: string;
  readonly author_name?: string[];
  readonly first_publish_year?: number;
  readonly isbn?: string[];
  readonly cover_i?: number;
}

interface RawShelfmarkDisplayField {
  readonly icon?: string;
  readonly label?: string;
  readonly value?: string;
}

interface RawShelfmarkItem {
  readonly id?: string | number;
  readonly provider_id?: string | number;
  readonly title?: string;
  readonly author?: string;
  readonly authors?: string[];
  readonly year?: number | string;
  readonly publish_year?: number | string;
  readonly isbn?: string | null;
  readonly isbn_13?: string | null;
  readonly isbn_10?: string | null;
  readonly cover?: string | null;
  readonly cover_url?: string | null;
  readonly preview?: string | null;
  readonly description?: string | null;
  readonly series_name?: string | null;
  readonly series_position?: number | null;
  readonly display_fields?: RawShelfmarkDisplayField[];
  readonly provider?: string | null;
  readonly source_url?: string | null;
}

function normalizeNonEmptyString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCoverUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (
    trimmed.startsWith('/api/covers/') &&
    trimmed.length <= MAX_COVER_PATH_LENGTH &&
    !trimmed.includes('..') &&
    !/[\s\r\n]/.test(trimmed)
  ) {
    return `/api/requests/books/cover?path=${encodeURIComponent(trimmed)}`;
  }
  return null;
}

function isValidShelfmarkCoverPath(coverPath: string): boolean {
  if (typeof coverPath !== 'string' || coverPath.length === 0 || coverPath.length > MAX_COVER_PATH_LENGTH) {
    return false;
  }
  if (!coverPath.startsWith('/api/covers/')) {
    return false;
  }
  if (
    coverPath.includes('..') ||
    coverPath.includes('\\') ||
    coverPath.includes('\r') ||
    coverPath.includes('\n') ||
    coverPath.includes('@') ||
    coverPath.includes('//')
  ) {
    return false;
  }
  return true;
}

function extractRating(displayFields: RawShelfmarkDisplayField[] | undefined): string | null {
  if (!Array.isArray(displayFields)) {
    return null;
  }
  const match = displayFields.find(
    (field) => field.label === 'Rating' || field.icon === 'star',
  );
  return match ? normalizeNonEmptyString(match.value) : null;
}

function normalizeHttpsUrl(raw: unknown): string | null {
  const value = normalizeNonEmptyString(raw);
  if (!value || !value.startsWith('https://')) {
    return null;
  }
  return value;
}

function parseYear(raw: number | string | undefined): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1000 && raw <= 2200) {
    return raw;
  }
  if (typeof raw === 'string') {
    const match = /^(\d{4})/.exec(raw.trim());
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (parsed >= 1000 && parsed <= 2200) {
        return parsed;
      }
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeProgress(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return null;
  }
  return Math.min(100, Math.max(0, raw));
}

export function createBookMetadataClient(
  options: CreateBookMetadataClientOptions,
): BookMetadataClient {
  const { config, logger } = options;
  const fetchImpl = options.fetchImpl ?? fetch;

  const trimmedShelfmark = config.shelfmarkUrl.trim().replace(/\/+$/, '');
  const shelfmarkApiKey = config.shelfmarkApiKey.trim();
  const shelfmarkUrl = trimmedShelfmark.length > 0 ? trimmedShelfmark : null;

  function buildShelfmarkHeaders(accept: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: accept };
    if (shelfmarkApiKey.length > 0) {
      headers['X-Api-Key'] = shelfmarkApiKey;
      headers['Authorization'] = `Bearer ${shelfmarkApiKey}`;
    }
    return headers;
  }

  async function searchShelfmark(
    query: string,
    sort?: BookSearchSort,
  ): Promise<BookSearchResult[] | null> {
    if (!shelfmarkUrl) {
      return null;
    }

    const baseValidation = validateServiceUrl(shelfmarkUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      logger?.warn(
        { reason: baseValidation.reason ?? 'Invalid Shelfmark URL' },
        'Shelfmark URL failed SSRF validation',
      );
      return null;
    }

    const target = new URL(`${shelfmarkUrl}/api/metadata/search`);
    target.searchParams.set('query', query);
    if (sort) {
      target.searchParams.set('sort', sort);
    }

    try {
      const response = await fetchImpl(target.toString(), {
        method: 'GET',
        headers: buildShelfmarkHeaders('application/json'),
        redirect: 'manual',
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        logger?.warn(
          { status: response.status, query },
          'Shelfmark metadata search returned non-OK status; falling back to Open Library',
        );
        return null;
      }
      const data = (await response.json()) as
        | RawShelfmarkItem[]
        | { books?: RawShelfmarkItem[]; results?: RawShelfmarkItem[]; items?: RawShelfmarkItem[] };

      const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data.books)
          ? data.books
          : Array.isArray(data.results)
            ? data.results
            : Array.isArray(data.items)
              ? data.items
              : null;

      if (!rawList) {
        logger?.warn(
          { query },
          'Shelfmark metadata search returned unexpected payload shape; falling back to Open Library',
        );
        return null;
      }

      const results: BookSearchResult[] = [];
      for (const item of rawList.slice(0, 24)) {
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        if (title.length === 0) {
          continue;
        }
        const authors = Array.isArray(item.authors)
          ? item.authors.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
          : typeof item.author === 'string' && item.author.trim().length > 0
            ? [item.author.trim()]
            : [];
        const idRaw = item.id ?? item.provider_id ?? `${title}-${authors[0] ?? 'unknown'}`;
        const isbn =
          normalizeNonEmptyString(item.isbn_13) ??
          normalizeNonEmptyString(item.isbn_10) ??
          normalizeNonEmptyString(item.isbn);

        results.push({
          externalId: `shelfmark:${String(idRaw)}`,
          title,
          authors,
          publishYear: parseYear(item.year ?? item.publish_year),
          isbn,
          coverUrl: normalizeCoverUrl(item.cover_url ?? item.cover ?? item.preview),
          description: normalizeNonEmptyString(item.description),
          seriesName: normalizeNonEmptyString(item.series_name),
          seriesPosition:
            typeof item.series_position === 'number' && Number.isFinite(item.series_position)
              ? item.series_position
              : null,
          rating: extractRating(item.display_fields),
          provider: normalizeNonEmptyString(item.provider),
          sourceUrl: normalizeHttpsUrl(item.source_url),
        });
      }
      return results;
    } catch (err) {
      logger?.warn(
        { err: err instanceof Error ? err.message : 'Unknown error', query },
        'Shelfmark metadata search failed; falling back to Open Library',
      );
      return null;
    }
  }

  async function searchOpenLibrary(query: string): Promise<BookSearchResult[]> {
    const target = new URL(OPEN_LIBRARY_SEARCH_URL);
    target.searchParams.set('q', query);
    target.searchParams.set('limit', '20');
    target.searchParams.set('fields', 'key,title,author_name,first_publish_year,isbn,cover_i');

    const response = await fetchImpl(target.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': `${config.appName}/1.0`,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Open Library returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { docs?: RawOpenLibraryDoc[] };
    const docs = Array.isArray(payload.docs) ? payload.docs : [];
    const results: BookSearchResult[] = [];

    for (const doc of docs) {
      const title = typeof doc.title === 'string' ? doc.title.trim() : '';
      const key = typeof doc.key === 'string' ? doc.key.trim() : '';
      if (title.length === 0 || key.length === 0) {
        continue;
      }

      const authors = Array.isArray(doc.author_name)
        ? doc.author_name.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
        : [];
      const isbn =
        Array.isArray(doc.isbn) && typeof doc.isbn[0] === 'string' && doc.isbn[0].trim().length > 0
          ? doc.isbn[0].trim()
          : null;
      const coverUrl =
        typeof doc.cover_i === 'number' && Number.isInteger(doc.cover_i) && doc.cover_i > 0
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
          : null;

      results.push({
        externalId: `ol:${key}`,
        title,
        authors,
        publishYear: parseYear(doc.first_publish_year),
        isbn,
        coverUrl,
      });
    }

    return results;
  }

  async function search(rawQuery: string, sort?: BookSearchSort): Promise<BookSearchResponse> {
    const query = rawQuery.trim();
    if (query.length === 0) {
      return { query: '', source: shelfmarkUrl ? 'shelfmark' : 'openlibrary', results: [] };
    }

    const shelfmarkResults = await searchShelfmark(query, sort);
    if (shelfmarkResults !== null) {
      return {
        query,
        source: 'shelfmark',
        results: shelfmarkResults,
      };
    }

    const olResults = await searchOpenLibrary(query);
    return {
      query,
      source: 'openlibrary',
      results: olResults,
    };
  }

  async function fetchCover(coverPath: string): Promise<BookCoverPayload | null> {
    if (!shelfmarkUrl || !isValidShelfmarkCoverPath(coverPath)) {
      return null;
    }

    const baseValidation = validateServiceUrl(shelfmarkUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      logger?.warn(
        { reason: baseValidation.reason ?? 'Invalid Shelfmark URL' },
        'Shelfmark URL failed SSRF validation during cover fetch',
      );
      return null;
    }

    const targetUrl = `${shelfmarkUrl}${coverPath}`;
    const targetValidation = validateServiceUrl(targetUrl);
    if (!targetValidation.ok || !targetValidation.url) {
      logger?.warn(
        { reason: targetValidation.reason ?? 'Invalid target URL' },
        'Shelfmark cover URL failed SSRF validation',
      );
      return null;
    }

    try {
      const response = await fetchImpl(targetValidation.url.toString(), {
        method: 'GET',
        headers: buildShelfmarkHeaders('image/*'),
        redirect: 'manual',
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        logger?.warn(
          { status: response.status },
          'Shelfmark cover fetch returned non-OK status',
        );
        return null;
      }

      const rawContentType = response.headers.get('content-type') ?? '';
      const contentType = (rawContentType.split(';')[0] ?? '').trim().toLowerCase();
      if (!contentType.startsWith('image/')) {
        logger?.warn({ contentType }, 'Shelfmark cover response was not an image');
        return null;
      }

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_COVER_BYTES) {
        logger?.warn(
          { byteLength: arrayBuffer.byteLength },
          'Shelfmark cover payload size out of bounds',
        );
        return null;
      }

      return {
        buffer: Buffer.from(arrayBuffer),
        contentType,
      };
    } catch (err) {
      logger?.warn(
        { err: err instanceof Error ? err.message : 'Unknown error' },
        'Shelfmark cover fetch failed',
      );
      return null;
    }
  }

  async function getStatus(): Promise<ShelfmarkStatusResponse> {
    if (!shelfmarkUrl) {
      return {
        configured: false,
        reachable: false,
        activeCount: 0,
        completeCount: 0,
        errorCount: 0,
        items: [],
      };
    }

    const unreachableResponse: ShelfmarkStatusResponse = {
      configured: true,
      reachable: false,
      activeCount: 0,
      completeCount: 0,
      errorCount: 0,
      items: [],
    };

    const baseValidation = validateServiceUrl(shelfmarkUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      logger?.warn(
        { reason: baseValidation.reason ?? 'Invalid Shelfmark URL' },
        'Shelfmark URL failed SSRF validation during status check',
      );
      return unreachableResponse;
    }

    const target = `${shelfmarkUrl}/api/status`;

    try {
      const response = await fetchImpl(target, {
        method: 'GET',
        headers: buildShelfmarkHeaders('application/json'),
        redirect: 'manual',
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        logger?.warn(
          { status: response.status },
          'Shelfmark status endpoint returned non-OK status',
        );
        return unreachableResponse;
      }

      const data: unknown = await response.json();
      if (!isRecord(data)) {
        logger?.warn({}, 'Shelfmark status endpoint returned non-object payload');
        return unreachableResponse;
      }

      let activeCount = 0;
      let completeCount = 0;
      let errorCount = 0;
      const items: ShelfmarkQueueItem[] = [];

      for (const bucket of ALL_STATUS_BUCKETS) {
        const rawBucket = data[bucket];
        if (!isRecord(rawBucket)) {
          continue;
        }
        const entries = Object.entries(rawBucket);
        if ((ACTIVE_BUCKETS as readonly string[]).includes(bucket)) {
          activeCount += entries.length;
        } else if (bucket === 'complete') {
          completeCount += entries.length;
        } else if (bucket === 'error') {
          errorCount += entries.length;
        }

        for (const [id, rawEntry] of entries) {
          if (items.length >= MAX_STATUS_ITEMS) {
            break;
          }
          if (id.trim().length === 0) {
            continue;
          }
          const entry = isRecord(rawEntry) ? rawEntry : {};
          const title = normalizeNonEmptyString(entry.title) ?? id;
          items.push({
            id,
            title,
            author: normalizeNonEmptyString(entry.author),
            status: bucket,
            progress: normalizeProgress(entry.progress),
            format: normalizeNonEmptyString(entry.format),
            statusMessage:
              normalizeNonEmptyString(entry.status_message) ??
              normalizeNonEmptyString(entry.message),
          });
        }
      }

      return {
        configured: true,
        reachable: true,
        activeCount,
        completeCount,
        errorCount,
        items,
      };
    } catch (err) {
      logger?.warn(
        { err: err instanceof Error ? err.message : 'Unknown error' },
        'Shelfmark status check failed',
      );
      return unreachableResponse;
    }
  }

  interface ShelfmarkRuntimeConfig {
    readonly releaseSearchTimeoutMs: number;
    readonly ebookReleaseSource: string;
    readonly audiobookReleaseSource: string;
    readonly defaultLanguages: ReadonlyArray<string>;
  }

  const DEFAULT_RUNTIME_CONFIG: ShelfmarkRuntimeConfig = {
    releaseSearchTimeoutMs: DEFAULT_RELEASE_SEARCH_TIMEOUT_MS + RELEASE_SEARCH_TIMEOUT_BUFFER_MS,
    ebookReleaseSource: DEFAULT_RELEASE_SOURCE,
    audiobookReleaseSource: DEFAULT_RELEASE_SOURCE,
    defaultLanguages: ['en'],
  };

  let cachedRuntimeConfig: { readonly value: ShelfmarkRuntimeConfig; readonly expiresAt: number } | null =
    null;
  let runtimeConfigInFlight: Promise<ShelfmarkRuntimeConfig> | null = null;

  function combineSignals(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    return callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
  }

  function normalizeReleaseSource(value: unknown): string | null {
    const trimmed = normalizeNonEmptyString(value);
    if (!trimmed || !SHELFMARK_RELEASE_SOURCE_RE.test(trimmed)) {
      return null;
    }
    return trimmed;
  }

  function parseShelfmarkRuntimeConfig(payload: unknown): ShelfmarkRuntimeConfig {
    if (!isRecord(payload)) {
      return DEFAULT_RUNTIME_CONFIG;
    }
    let releaseSearchTimeoutMs = DEFAULT_RUNTIME_CONFIG.releaseSearchTimeoutMs;
    if (
      typeof payload.release_search_timeout === 'number' &&
      Number.isFinite(payload.release_search_timeout) &&
      payload.release_search_timeout > 0
    ) {
      const mirrored =
        Math.round(payload.release_search_timeout * 1000) + RELEASE_SEARCH_TIMEOUT_BUFFER_MS;
      releaseSearchTimeoutMs = Math.min(
        MAX_RELEASE_SEARCH_TIMEOUT_MS,
        Math.max(MIN_RELEASE_SEARCH_TIMEOUT_MS, mirrored),
      );
    }

    const ebookReleaseSource =
      normalizeReleaseSource(payload.default_release_source) ?? DEFAULT_RELEASE_SOURCE;
    const audiobookReleaseSource =
      normalizeReleaseSource(payload.default_release_source_audiobook) ?? ebookReleaseSource;

    const rawLanguages = Array.isArray(payload.default_language)
      ? payload.default_language
          .map((item) => normalizeNonEmptyString(item))
          .filter((item): item is string => item !== null)
      : [];
    const defaultLanguages = rawLanguages.length > 0 ? rawLanguages : DEFAULT_RUNTIME_CONFIG.defaultLanguages;

    return {
      releaseSearchTimeoutMs,
      ebookReleaseSource,
      audiobookReleaseSource,
      defaultLanguages,
    };
  }

  async function getShelfmarkRuntimeConfig(): Promise<ShelfmarkRuntimeConfig> {
    if (!shelfmarkUrl) {
      return DEFAULT_RUNTIME_CONFIG;
    }
    const now = Date.now();
    if (cachedRuntimeConfig && now < cachedRuntimeConfig.expiresAt) {
      return cachedRuntimeConfig.value;
    }
    if (runtimeConfigInFlight) {
      return runtimeConfigInFlight;
    }

    const configUrl = `${shelfmarkUrl}/api/config`;
    const validation = validateServiceUrl(configUrl);
    if (!validation.ok || !validation.url) {
      logger?.warn(
        { reason: validation.reason ?? 'Invalid URL' },
        'Shelfmark /api/config URL failed SSRF validation; using default release search settings',
      );
      cachedRuntimeConfig = {
        value: DEFAULT_RUNTIME_CONFIG,
        expiresAt: now + SHELFMARK_CONFIG_FAILURE_TTL_MS,
      };
      return DEFAULT_RUNTIME_CONFIG;
    }

    const targetUrl = validation.url.toString();
    const fetchPromise = (async (): Promise<ShelfmarkRuntimeConfig> => {
      try {
        const res = await fetchImpl(targetUrl, {
          method: 'GET',
          headers: buildShelfmarkHeaders('application/json'),
          redirect: 'manual',
          signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
        });
        if (!res.ok) {
          logger?.warn(
            { status: res.status },
            'Shelfmark /api/config returned non-OK status; using default release search settings',
          );
          cachedRuntimeConfig = {
            value: DEFAULT_RUNTIME_CONFIG,
            expiresAt: Date.now() + SHELFMARK_CONFIG_FAILURE_TTL_MS,
          };
          return DEFAULT_RUNTIME_CONFIG;
        }
        const payload: unknown = await res.json();
        const parsed = parseShelfmarkRuntimeConfig(payload);
        cachedRuntimeConfig = {
          value: parsed,
          expiresAt: Date.now() + SHELFMARK_CONFIG_CACHE_TTL_MS,
        };
        return parsed;
      } catch (err) {
        logger?.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Shelfmark /api/config fetch failed; using default release search settings',
        );
        cachedRuntimeConfig = {
          value: DEFAULT_RUNTIME_CONFIG,
          expiresAt: Date.now() + SHELFMARK_CONFIG_FAILURE_TTL_MS,
        };
        return DEFAULT_RUNTIME_CONFIG;
      } finally {
        runtimeConfigInFlight = null;
      }
    })();

    runtimeConfigInFlight = fetchPromise;
    return fetchPromise;
  }

  async function raceWithAbort<T>(
    promise: Promise<T>,
    callerSignal?: AbortSignal,
  ): Promise<T | null> {
    if (!callerSignal) {
      return promise;
    }
    if (callerSignal.aborted) {
      return null;
    }
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<null>((resolve) => {
          onAbort = () => resolve(null);
          callerSignal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) {
        callerSignal.removeEventListener('abort', onAbort);
      }
    }
  }

  async function tryAutoFulfillShelfmarkRelease(
    input: CreateBookRequest,
    provider: string,
    providerId: string,
    callerSignal?: AbortSignal,
  ): Promise<boolean> {
    if (!shelfmarkUrl || !config.shelfmarkAutoFulfill || callerSignal?.aborted) {
      return false;
    }

    const runtimeConfig = await raceWithAbort(getShelfmarkRuntimeConfig(), callerSignal);
    if (!runtimeConfig || callerSignal?.aborted) {
      return false;
    }

    const releaseSource =
      input.kind === 'audiobook'
        ? runtimeConfig.audiobookReleaseSource
        : runtimeConfig.ebookReleaseSource;

    const searchUrl =
      `${shelfmarkUrl}/api/releases` +
      `?provider=${encodeURIComponent(provider)}` +
      `&book_id=${encodeURIComponent(providerId)}` +
      `&source=${encodeURIComponent(releaseSource)}` +
      `&content_type=${encodeURIComponent(input.kind)}`;
    const searchValidation = validateServiceUrl(searchUrl);
    if (!searchValidation.ok || !searchValidation.url) {
      logger?.warn(
        { reason: searchValidation.reason ?? 'Invalid URL' },
        'Shelfmark release search URL failed SSRF validation during auto-fulfill',
      );
      return false;
    }

    let rawReleases: RawShelfmarkRelease[] = [];
    try {
      const searchRes = await fetchImpl(searchValidation.url.toString(), {
        method: 'GET',
        headers: buildShelfmarkHeaders('application/json'),
        redirect: 'manual',
        signal: combineSignals(runtimeConfig.releaseSearchTimeoutMs, callerSignal),
      });
      if (!searchRes.ok) {
        logger?.warn(
          { status: searchRes.status, provider, kind: input.kind, source: releaseSource },
          'Shelfmark release search returned non-OK status during auto-fulfill; falling back to manual request',
        );
        return false;
      }
      const payload: unknown = await searchRes.json();
      if (isRecord(payload) && Array.isArray(payload.releases)) {
        rawReleases = payload.releases.filter(isRecord);
      }
    } catch (err) {
      if (!callerSignal?.aborted) {
        logger?.warn(
          {
            err: err instanceof Error ? err.message : 'Unknown error',
            provider,
            kind: input.kind,
            source: releaseSource,
            timeoutMs: runtimeConfig.releaseSearchTimeoutMs,
          },
          'Shelfmark release search failed during auto-fulfill; falling back to manual request',
        );
      }
      return false;
    }

    if (callerSignal?.aborted) {
      return false;
    }

    const matched = pickBestShelfmarkRelease(
      {
        title: input.title,
        authors: input.authors,
        kind: input.kind,
        publishYear: input.publishYear,
        allowedLanguages: runtimeConfig.defaultLanguages,
      },
      rawReleases,
    );
    if (!matched) {
      return false;
    }

    const downloadUrl = `${shelfmarkUrl}/api/releases/download`;
    const downloadValidation = validateServiceUrl(downloadUrl);
    if (!downloadValidation.ok || !downloadValidation.url) {
      logger?.warn(
        { reason: downloadValidation.reason ?? 'Invalid URL' },
        'Shelfmark download URL failed SSRF validation during auto-fulfill',
      );
      return false;
    }

    const downloadPayload: Record<string, unknown> = {
      ...matched.release,
      source: matched.source,
      source_id: matched.sourceId,
      title: input.title,
      author: input.authors[0] ?? 'Unknown author',
      content_type: input.kind,
      ...(input.publishYear !== null ? { year: input.publishYear } : {}),
      ...(input.seriesName ? { series_name: input.seriesName } : {}),
      ...(input.seriesPosition !== null ? { series_position: input.seriesPosition } : {}),
    };

    try {
      const downloadRes = await fetchImpl(downloadValidation.url.toString(), {
        method: 'POST',
        headers: {
          ...buildShelfmarkHeaders('application/json'),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(downloadPayload),
        redirect: 'manual',
        signal: combineSignals(SEARCH_TIMEOUT_MS, callerSignal),
      });
      if (!downloadRes.ok) {
        logger?.warn(
          { status: downloadRes.status, source: matched.source, kind: input.kind },
          'Shelfmark release download returned non-OK status during auto-fulfill; falling back to manual request',
        );
        return false;
      }
      return true;
    } catch (err) {
      if (!callerSignal?.aborted) {
        logger?.warn(
          { err: err instanceof Error ? err.message : 'Unknown error', source: matched.source },
          'Shelfmark release download failed during auto-fulfill; falling back to manual request',
        );
      }
      return false;
    }
  }

  async function submitShelfmarkRequest(
    user: AuthUser,
    input: CreateBookRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<{
    readonly forwarded: boolean;
    readonly autoFulfilled?: boolean;
    readonly shelfmarkRequestId: number | null;
  }> {
    const callerSignal = options?.signal;
    if (!shelfmarkUrl || callerSignal?.aborted) {
      return { forwarded: false, autoFulfilled: false, shelfmarkRequestId: null };
    }

    const targetUrl = `${shelfmarkUrl}/api/requests`;
    const validation = validateServiceUrl(targetUrl);
    if (!validation.ok || !validation.url) {
      const reason = validation.reason ?? 'Invalid Shelfmark URL';
      logger?.warn({ reason }, 'Shelfmark URL failed SSRF validation during request submission');
      throw new ShelfmarkRequestError(`Shelfmark request failed: ${reason}`, null);
    }

    const rawExternalId = input.externalId?.trim() ?? '';
    const strippedExternalId = rawExternalId.startsWith('shelfmark:')
      ? rawExternalId.slice('shelfmark:'.length).trim()
      : rawExternalId;
    const providerId =
      strippedExternalId.length > 0 ? strippedExternalId : (input.isbn ?? input.title);
    const provider =
      input.provider ?? (rawExternalId.startsWith('ol:') ? 'metadata' : 'hardcover');

    if (
      config.shelfmarkAutoFulfill &&
      strippedExternalId.length > 0 &&
      provider !== 'metadata'
    ) {
      const autoFulfilled = await tryAutoFulfillShelfmarkRelease(
        input,
        provider,
        providerId,
        callerSignal,
      );
      if (autoFulfilled) {
        return { forwarded: true, autoFulfilled: true, shelfmarkRequestId: null };
      }
      if (callerSignal?.aborted) {
        return { forwarded: false, autoFulfilled: false, shelfmarkRequestId: null };
      }
    }

    const trimmedNote = input.note.trim();
    const attribution = `Requested by ${user.username} via Home Lobby`;
    const note = trimmedNote.length > 0 ? `${trimmedNote} (${attribution})` : attribution;

    const requestBody = {
      book_data: {
        title: input.title,
        author: input.authors[0] ?? 'Unknown author',
        content_type: input.kind,
        provider,
        provider_id: providerId,
        ...(input.publishYear !== null ? { year: input.publishYear } : {}),
        ...(input.seriesName ? { series_name: input.seriesName } : {}),
        ...(input.seriesPosition !== null ? { series_position: input.seriesPosition } : {}),
        ...(input.sourceUrl ? { source_url: input.sourceUrl } : {}),
      },
      release_data: null,
      context: {
        source: '*',
        content_type: input.kind,
        request_level: 'book',
      },
      note,
    };

    const response = await fetchImpl(validation.url.toString(), {
      method: 'POST',
      headers: {
        ...buildShelfmarkHeaders('application/json'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      redirect: 'manual',
      signal: combineSignals(SEARCH_TIMEOUT_MS, callerSignal),
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const rawText = await response.text();
        if (rawText.trim().length > 0) {
          try {
            const parsedErr: unknown = JSON.parse(rawText);
            if (isRecord(parsedErr)) {
              const extracted =
                normalizeNonEmptyString(parsedErr.error) ??
                normalizeNonEmptyString(parsedErr.message) ??
                normalizeNonEmptyString(parsedErr.detail);
              if (extracted) {
                detail = extracted;
              }
            }
          } catch {
            detail = rawText.trim().slice(0, 200);
          }
        }
      } catch {
        // Keep HTTP status fallback when reading error body fails.
      }
      if (shelfmarkApiKey.length > 0) {
        detail = detail.split(shelfmarkApiKey).join('[redacted]');
      }
      logger?.warn(
        { status: response.status, detail },
        'Shelfmark request submission returned non-OK status',
      );
      throw new ShelfmarkRequestError(`Shelfmark request failed: ${detail}`, response.status);
    }

    let shelfmarkRequestId: number | null = null;
    try {
      const payload: unknown = await response.json();
      if (isRecord(payload) && typeof payload.id === 'number' && Number.isFinite(payload.id)) {
        shelfmarkRequestId = payload.id;
      }
    } catch {
      // Treat non-JSON 2xx responses as forwarded without an ID.
    }

    return {
      forwarded: true,
      shelfmarkRequestId,
    };
  }

  return {
    shelfmarkUrl,
    autoFulfillEnabled: config.shelfmarkAutoFulfill,
    search,
    fetchCover,
    getStatus,
    submitShelfmarkRequest,
  };
}
