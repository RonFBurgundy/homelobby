import type {
  AudiobookCollection,
  AudiobookCollectionKind,
  AudiobookCollectionsResponse,
  AudiobookItem,
  AudiobookSort,
  AudiobooksResponse,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { validateServiceUrl } from '../security/ssrf.js';
import {
  extractPodcastList,
  normalizePodcastDetail,
  type AbsPodcastDetail,
  type AbsPodcastSummary,
} from './audiobookshelfPodcasts.js';

export type {
  AbsPodcastDetail,
  AbsPodcastEpisode,
  AbsPodcastSummary,
} from './audiobookshelfPodcasts.js';

const API_TIMEOUT_MS = 10_000;
const DOWNLOAD_HEADERS_TIMEOUT_MS = 30_000;
const DOWNLOAD_IDLE_TIMEOUT_MS = 120_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 100;

export interface AudiobookshelfLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface ListAudiobooksParams {
  readonly q?: string;
  readonly sort?: AudiobookSort;
  readonly limit?: number;
}

export interface AudiobookItemsPageParams {
  /** Zero-based page index. */
  readonly page: number;
  /** Items per library per page (clamped to 1..100). */
  readonly limit?: number;
}

export interface AudiobookItemsPage {
  readonly configured: boolean;
  readonly items: AudiobookItem[];
  /** True while at least one library returned a full page, so another page may exist. */
  readonly hasMore: boolean;
}

export interface AudiobookCoverPayload {
  readonly buffer: Buffer;
  readonly contentType: string;
}

export interface AudiobookDownloadStreamPayload {
  readonly response: Response;
  readonly filename: string;
  readonly body: ReadableStream<Uint8Array> | null;
}

export interface ListPodcastsParams {
  readonly q?: string;
  /** Zero-based page index. */
  readonly page?: number;
  readonly limit?: number;
}

export interface PodcastsPage {
  readonly items: AbsPodcastSummary[];
  readonly hasMore: boolean;
}

export interface AudiobookshelfClient {
  isConfigured(): boolean;
  /**
   * Synchronous answer from a cached probe: true once a podcast library was seen. The app
   * re-probes on an interval (`refreshPodcastLibraries`), so a library added later appears.
   */
  hasPodcastLibrary?(): boolean;
  /** Re-probes the podcast libraries now and resolves to whether one exists; never rejects. */
  refreshPodcastLibraries?(): Promise<boolean>;
  listPodcasts?(params?: ListPodcastsParams): Promise<PodcastsPage>;
  /** Expanded podcast with its episodes (newest first); null when missing or not a podcast. */
  fetchPodcast?(podcastId: string): Promise<AbsPodcastDetail | null>;
  /** Streams one episode's audio file; null when the podcast or episode is missing. */
  fetchPodcastEpisodeDownload?(
    podcastId: string,
    episodeId: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<AudiobookDownloadStreamPayload | null>;

  listAudiobooks(params?: ListAudiobooksParams): Promise<AudiobooksResponse>;
  /** Unsorted, unsliced page of every book library, for full-library indexing. */
  listItemsPage?(params: AudiobookItemsPageParams): Promise<AudiobookItemsPage>;
  listCollections?(): Promise<AudiobookCollectionsResponse>;
  /** Single expanded book item by id; null when missing or not a book. */
  fetchItem?(itemId: string): Promise<AudiobookItem | null>;
  fetchCover(itemId: string): Promise<AudiobookCoverPayload | null>;
  fetchDownloadStream(
    itemId: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<AudiobookDownloadStreamPayload | null>;
}

export interface CreateAudiobookshelfClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: AudiobookshelfLogger;
}

interface AudiobookshelfLibrary {
  readonly id: string;
  readonly mediaType: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseCommaSeparatedNames(value: unknown): string[] {
  const raw = asNonEmptyString(value);
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function parseNameList(arrayValue: unknown, fallbackString: unknown): string[] {
  if (Array.isArray(arrayValue)) {
    const names: string[] = [];
    for (const entry of arrayValue) {
      if (typeof entry === 'string') {
        const name = asNonEmptyString(entry);
        if (name) {
          names.push(name);
        }
      } else if (isRecord(entry)) {
        const name = asNonEmptyString(entry['name']);
        if (name) {
          names.push(name);
        }
      }
    }
    if (names.length > 0) {
      return names;
    }
  }
  return parseCommaSeparatedNames(fallbackString);
}

function parseSeriesName(metadata: Record<string, unknown>): string | null {
  const direct = asNonEmptyString(metadata['seriesName']);
  if (direct) {
    return direct;
  }
  const series = metadata['series'];
  if (Array.isArray(series) && series.length > 0 && isRecord(series[0])) {
    return asNonEmptyString(series[0]['name']);
  }
  return null;
}

function parsePublishedYear(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return String(value);
  }
  return asNonEmptyString(value);
}

function parseAddedAt(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const str = asNonEmptyString(value);
  if (!str) {
    return null;
  }
  const date = new Date(str);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeLibraryItem(raw: unknown, fallbackLibraryId: string): AudiobookItem | null {
  if (!isRecord(raw)) {
    return null;
  }

  const id = asNonEmptyString(raw['id']);
  if (!id) {
    return null;
  }

  const libraryId = asNonEmptyString(raw['libraryId']) ?? fallbackLibraryId;
  const media = isRecord(raw['media']) ? raw['media'] : {};
  const metadata = isRecord(media['metadata']) ? media['metadata'] : {};

  const title = asNonEmptyString(metadata['title']) ?? 'Untitled';
  const subtitle = asNonEmptyString(metadata['subtitle']);
  const authors = parseNameList(metadata['authors'], metadata['authorName']);
  const narrators = parseNameList(metadata['narrators'], metadata['narratorName']);
  const seriesName = parseSeriesName(metadata);
  const publishedYear = parsePublishedYear(metadata['publishedYear']);
  const description = asNonEmptyString(metadata['description']);

  const genres: string[] = [];
  if (Array.isArray(metadata['genres'])) {
    for (const genre of metadata['genres']) {
      const g = asNonEmptyString(genre);
      if (g) {
        genres.push(g);
      }
    }
  }

  const rawDuration = asFiniteNumber(media['duration']);
  const durationSeconds = rawDuration !== null && rawDuration >= 0 ? rawDuration : null;

  const rawChapters = asFiniteNumber(media['numChapters']);
  const chaptersArray = Array.isArray(media['chapters']) ? media['chapters'] : null;
  const numChapters =
    rawChapters !== null && Number.isInteger(rawChapters) && rawChapters >= 0
      ? rawChapters
      : chaptersArray !== null
        ? chaptersArray.length
        : null;

  const addedAt = parseAddedAt(raw['addedAt']);
  const encodedId = encodeURIComponent(id);

  return {
    id,
    libraryId,
    title,
    subtitle,
    authors,
    narrators,
    seriesName,
    publishedYear,
    description,
    genres,
    durationSeconds,
    numChapters,
    addedAt,
    coverUrl: `/api/audiobooks/${encodedId}/cover`,
    downloadUrl: `/api/audiobooks/${encodedId}/download`,
  };
}

function extractLibraries(payload: unknown, wantedType = 'book'): AudiobookshelfLibrary[] {
  const list = isRecord(payload) && Array.isArray(payload['libraries'])
    ? payload['libraries']
    : Array.isArray(payload)
      ? payload
      : [];

  const libraries: AudiobookshelfLibrary[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = asNonEmptyString(entry['id']);
    const mediaType = asNonEmptyString(entry['mediaType']);
    if (id && mediaType === wantedType) {
      libraries.push({ id, mediaType });
    }
  }
  return libraries;
}

function extractSearchItems(payload: unknown, libraryId: string): AudiobookItem[] {
  if (!isRecord(payload) || !Array.isArray(payload['book'])) {
    return [];
  }
  const items: AudiobookItem[] = [];
  for (const entry of payload['book']) {
    const rawItem = isRecord(entry) && isRecord(entry['libraryItem']) ? entry['libraryItem'] : entry;
    const normalized = normalizeLibraryItem(rawItem, libraryId);
    if (normalized) {
      items.push(normalized);
    }
  }
  return items;
}

function extractListItems(payload: unknown, libraryId: string): AudiobookItem[] {
  const rawList = isRecord(payload)
    ? Array.isArray(payload['results'])
      ? payload['results']
      : Array.isArray(payload['items'])
        ? payload['items']
        : []
    : Array.isArray(payload)
      ? payload
      : [];

  const items: AudiobookItem[] = [];
  for (const entry of rawList) {
    const normalized = normalizeLibraryItem(entry, libraryId);
    if (normalized) {
      items.push(normalized);
    }
  }
  return items;
}

function extractCollectionsFromPayload(
  payload: unknown,
  kind: AudiobookCollectionKind,
  fallbackLibraryId: string,
): AudiobookCollection[] {
  const rawList = isRecord(payload)
    ? Array.isArray(payload['results'])
      ? payload['results']
      : Array.isArray(payload['collections'])
        ? payload['collections']
        : Array.isArray(payload['series'])
          ? payload['series']
          : []
    : Array.isArray(payload)
      ? payload
      : [];

  const collections: AudiobookCollection[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = asNonEmptyString(entry['id']);
    const name = asNonEmptyString(entry['name']);
    if (!id || !name) {
      continue;
    }
    const description = asNonEmptyString(entry['description']);
    const rawBooks = Array.isArray(entry['books']) ? entry['books'] : [];
    const items: AudiobookItem[] = [];
    for (const rawBook of rawBooks) {
      const normalized = normalizeLibraryItem(rawBook, fallbackLibraryId);
      if (normalized) {
        items.push(normalized);
      }
    }
    collections.push({
      id,
      kind,
      name,
      description,
      itemCount: items.length,
      items,
    });
  }
  return collections;
}

function sortItems(items: AudiobookItem[], sort: AudiobookSort): AudiobookItem[] {
  return [...items].sort((a, b) => {
    if (sort === 'title') {
      return a.title.localeCompare(b.title);
    }
    if (sort === 'author') {
      const authorA = a.authors[0] ?? '';
      const authorB = b.authors[0] ?? '';
      const cmp = authorA.localeCompare(authorB);
      return cmp !== 0 ? cmp : a.title.localeCompare(b.title);
    }
    // newest
    const timeA = a.addedAt ? Date.parse(a.addedAt) : 0;
    const timeB = b.addedAt ? Date.parse(b.addedAt) : 0;
    if (timeB !== timeA) {
      return timeB - timeA;
    }
    return a.title.localeCompare(b.title);
  });
}

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/[\r\n\t\0]/g, '')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

function parseFilenameFromDisposition(headerValue: string | null, fallback: string): string {
  if (!headerValue) {
    return fallback;
  }
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(headerValue);
  if (utf8Match && utf8Match[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8Match[1]), fallback);
    } catch {
      return sanitizeFilename(utf8Match[1], fallback);
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(headerValue);
  if (quotedMatch && quotedMatch[1]) {
    return sanitizeFilename(quotedMatch[1], fallback);
  }
  const plainMatch = /filename=([^;]+)/i.exec(headerValue);
  if (plainMatch && plainMatch[1]) {
    return sanitizeFilename(plainMatch[1], fallback);
  }
  return fallback;
}

function clampLimit(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_LIMIT;
  }
  const int = Math.trunc(raw);
  if (int < 1) {
    return 1;
  }
  return Math.min(int, MAX_LIMIT);
}

export function createAudiobookshelfClient(
  options: CreateAudiobookshelfClientOptions,
): AudiobookshelfClient {
  const { config, fetchImpl = fetch, logger } = options;

  function getValidatedCredentials(): { readonly baseUrl: string; readonly apiKey: string } {
    const rawUrl = config.audiobookshelfUrl.trim().replace(/\/+$/, '');
    const apiKey = config.audiobookshelfApiKey.trim();
    const validation = validateServiceUrl(rawUrl);
    if (!validation.ok) {
      throw new Error(`Invalid AUDIOBOOKSHELF_URL: ${validation.reason}`);
    }
    return { baseUrl: rawUrl, apiKey };
  }

  function isConfigured(): boolean {
    return (
      config.audiobookshelfUrl.trim().length > 0 &&
      config.audiobookshelfApiKey.trim().length > 0
    );
  }

  async function fetchJson(url: string, apiKey: string): Promise<unknown> {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Audiobookshelf responded with status ${response.status}`);
    }
    return response.json();
  }

  async function getBookLibraries(baseUrl: string, apiKey: string): Promise<AudiobookshelfLibrary[]> {
    const librariesPayload = await fetchJson(`${baseUrl}/api/libraries`, apiKey);
    return extractLibraries(librariesPayload);
  }

  /** Streams one ABS file with a headers timeout, an idle timeout and caller-abort propagation. */
  async function openDownloadStream(
    url: string,
    apiKey: string,
    fallbackFilename: string,
    signal: AbortSignal | undefined,
  ): Promise<AudiobookDownloadStreamPayload | null> {
    const controller = new AbortController();
    const callerSignal = signal;
    const onCallerAbort = () => {
      controller.abort(callerSignal?.reason);
    };

    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort(callerSignal.reason);
      } else {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    const headersTimer = setTimeout(() => {
      controller.abort(new Error('Audiobookshelf download headers timeout'));
    }, DOWNLOAD_HEADERS_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetchImpl(
        url,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          redirect: 'manual',
          signal: controller.signal,
        },
      );
    } catch (err) {
      clearTimeout(headersTimer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
      throw err;
    }
    clearTimeout(headersTimer);

    if (response.status === 404) {
      callerSignal?.removeEventListener('abort', onCallerAbort);
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!response.ok) {
      callerSignal?.removeEventListener('abort', onCallerAbort);
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Audiobookshelf download responded with status ${response.status}`);
    }

          const filename = parseFilenameFromDisposition(
      response.headers.get('content-disposition'),
      sanitizeFilename(fallbackFilename, 'download'),
    );

    const upstreamBody = response.body;
    if (!upstreamBody) {
      callerSignal?.removeEventListener('abort', onCallerAbort);
      return { response, filename, body: null };
    }

    const reader = upstreamBody.getReader();
    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      callerSignal?.removeEventListener('abort', onCallerAbort);
    };

    const body = new ReadableStream<Uint8Array>({
      async pull(streamController) {
        if (idleTimer !== undefined) {
          clearTimeout(idleTimer);
        }
        idleTimer = setTimeout(() => {
          const stallErr = new Error('Audiobookshelf download stalled');
          cleanup();
          controller.abort(stallErr);
          streamController.error(stallErr);
          void reader.cancel(stallErr).catch(() => undefined);
        }, DOWNLOAD_IDLE_TIMEOUT_MS);

        try {
          const { done, value } = await reader.read();
          if (idleTimer !== undefined) {
            clearTimeout(idleTimer);
            idleTimer = undefined;
          }
          if (done) {
            cleanup();
            streamController.close();
            return;
          }
          streamController.enqueue(value);
        } catch (err) {
          cleanup();
          streamController.error(err);
        }
      },
      async cancel(reason) {
        cleanup();
        controller.abort(reason);
        await reader.cancel(reason).catch(() => undefined);
      },
    });

    return { response, filename, body };
  }

  async function getPodcastLibraries(baseUrl: string, apiKey: string): Promise<AudiobookshelfLibrary[]> {
    const librariesPayload = await fetchJson(`${baseUrl}/api/libraries`, apiKey);
    return extractLibraries(librariesPayload, 'podcast');
  }

  let podcastLibraryKnown = false;
  let podcastLibraryProbe: Promise<boolean> | null = null;

  function refreshPodcastLibraries(): Promise<boolean> {
    if (!isConfigured()) {
      podcastLibraryKnown = false;
      return Promise.resolve(false);
    }
    if (podcastLibraryProbe) {
      return podcastLibraryProbe;
    }
    const probe = (async (): Promise<boolean> => {
      try {
        const { baseUrl, apiKey } = getValidatedCredentials();
        podcastLibraryKnown = (await getPodcastLibraries(baseUrl, apiKey)).length > 0;
      } catch (err) {
        // Keep the previous answer: a transient ABS outage must not hide the page.
        logger?.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to probe Audiobookshelf podcast libraries',
        );
      } finally {
        podcastLibraryProbe = null;
      }
      return podcastLibraryKnown;
    })();
    podcastLibraryProbe = probe;
    return probe;
  }

  function hasPodcastLibrary(): boolean {
    if (!isConfigured()) {
      return false;
    }
    return podcastLibraryKnown;
  }

  async function fetchPodcast(podcastId: string): Promise<AbsPodcastDetail | null> {
    if (!isConfigured()) {
      return null;
    }
    const { baseUrl, apiKey } = getValidatedCredentials();
    const response = await fetchImpl(
      `${baseUrl}/api/items/${encodeURIComponent(podcastId)}?expanded=1`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      },
    );
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Audiobookshelf podcast responded with status ${response.status}`);
    }
    return normalizePodcastDetail(await response.json());
  }

  return {
    isConfigured,
    hasPodcastLibrary,
    refreshPodcastLibraries,

    async listPodcasts(params: ListPodcastsParams = {}): Promise<PodcastsPage> {
      if (!isConfigured()) {
        return { items: [], hasMore: false };
      }
      const { baseUrl, apiKey } = getValidatedCredentials();
      const q = (params.q ?? '').trim();
      const limit = clampLimit(params.limit);
      const page = Math.max(0, Math.trunc(params.page ?? 0));
      const libraries = await getPodcastLibraries(baseUrl, apiKey);
      podcastLibraryKnown = libraries.length > 0;
      const deduped = new Map<string, AbsPodcastSummary>();
      let hasMore = false;
      for (const lib of libraries) {
        const encodedLibId = encodeURIComponent(lib.id);
        const url =
          q.length > 0
            ? `${baseUrl}/api/libraries/${encodedLibId}/search?q=${encodeURIComponent(q)}&limit=${limit}`
            : `${baseUrl}/api/libraries/${encodedLibId}/items?sort=${encodeURIComponent('media.metadata.title')}&limit=${limit}&page=${page}&minified=1`;
        const found = extractPodcastList(await fetchJson(url, apiKey));
        // Search has no paging: a single capped page.
        if (q.length === 0 && found.length >= limit) {
          hasMore = true;
        }
        for (const podcast of found) {
          if (!deduped.has(podcast.id)) {
            deduped.set(podcast.id, podcast);
          }
        }
      }
      const items = Array.from(deduped.values()).sort((a, b) => a.title.localeCompare(b.title));
      return { items, hasMore };
    },

    fetchPodcast,

    async fetchPodcastEpisodeDownload(
      podcastId: string,
      episodeId: string,
      options?: { readonly signal?: AbortSignal },
    ): Promise<AudiobookDownloadStreamPayload | null> {
      if (!isConfigured()) {
        return null;
      }
      const detail = await fetchPodcast(podcastId);
      const episode = detail?.episodes.find((candidate) => candidate.id === episodeId);
      if (!episode || episode.fileId === null) {
        return null;
      }
      const { baseUrl, apiKey } = getValidatedCredentials();
      return openDownloadStream(
        `${baseUrl}/api/items/${encodeURIComponent(podcastId)}/file/${encodeURIComponent(episode.fileId)}/download`,
        apiKey,
        episode.fileName ?? `${episode.title}.mp3`,
        options?.signal,
      );
    },

    async listAudiobooks(params: ListAudiobooksParams = {}): Promise<AudiobooksResponse> {
      if (!isConfigured()) {
        return { configured: false, items: [], total: 0 };
      }

      const { baseUrl, apiKey } = getValidatedCredentials();
      const q = (params.q ?? '').trim();
      const sort: AudiobookSort = params.sort ?? 'newest';
      const limit = clampLimit(params.limit);

      const bookLibraries = await getBookLibraries(baseUrl, apiKey);

      const deduped = new Map<string, AudiobookItem>();

      for (const lib of bookLibraries) {
        const encodedLibId = encodeURIComponent(lib.id);
        let url: string;
        if (q.length > 0) {
          url = `${baseUrl}/api/libraries/${encodedLibId}/search?q=${encodeURIComponent(q)}&limit=${limit}`;
        } else {
          const sortField =
            sort === 'title'
              ? 'media.metadata.title'
              : sort === 'author'
                ? 'media.metadata.authorName'
                : 'addedAt';
          const desc = sort === 'newest' ? 1 : 0;
          url = `${baseUrl}/api/libraries/${encodedLibId}/items?sort=${encodeURIComponent(sortField)}&desc=${desc}&limit=${limit}`;
        }

        try {
          const payload = await fetchJson(url, apiKey);
          const libItems =
            q.length > 0
              ? extractSearchItems(payload, lib.id)
              : extractListItems(payload, lib.id);
          for (const item of libItems) {
            if (!deduped.has(item.id)) {
              deduped.set(item.id, item);
            }
          }
        } catch (err) {
          logger?.warn(
            { libraryId: lib.id, err: err instanceof Error ? err.message : 'Unknown error' },
            'Failed to fetch Audiobookshelf library items',
          );
          if (bookLibraries.length === 1) {
            throw err;
          }
        }
      }

      const sorted = sortItems(Array.from(deduped.values()), sort);
      const items = sorted.slice(0, limit);

      return {
        configured: true,
        items,
        total: deduped.size,
      };
    },

    async listItemsPage(params: AudiobookItemsPageParams): Promise<AudiobookItemsPage> {
      if (!isConfigured()) {
        return { configured: false, items: [], hasMore: false };
      }
      const { baseUrl, apiKey } = getValidatedCredentials();
      const limit = clampLimit(params.limit ?? MAX_LIMIT);
      const page = Math.max(0, Math.trunc(params.page));
      const bookLibraries = await getBookLibraries(baseUrl, apiKey);
      const deduped = new Map<string, AudiobookItem>();
      let hasMore = false;
      for (const lib of bookLibraries) {
        const url = `${baseUrl}/api/libraries/${encodeURIComponent(lib.id)}/items?limit=${limit}&page=${page}`;
        const payload = await fetchJson(url, apiKey);
        const libItems = extractListItems(payload, lib.id);
        if (libItems.length >= limit) {
          hasMore = true;
        }
        for (const item of libItems) {
          if (!deduped.has(item.id)) {
            deduped.set(item.id, item);
          }
        }
      }
      return { configured: true, items: Array.from(deduped.values()), hasMore };
    },

    async listCollections(): Promise<AudiobookCollectionsResponse> {
      if (!isConfigured()) {
        return { configured: false, collections: [], series: [] };
      }

      const { baseUrl, apiKey } = getValidatedCredentials();
      const bookLibraries = await getBookLibraries(baseUrl, apiKey);

      const collectionsMap = new Map<string, AudiobookCollection>();
      const seriesMap = new Map<string, AudiobookCollection>();

      const tasks = bookLibraries.flatMap((lib) => {
        const encodedLibId = encodeURIComponent(lib.id);
        return [
          {
            libraryId: lib.id,
            kind: 'collection' as const,
            url: `${baseUrl}/api/libraries/${encodedLibId}/collections`,
          },
          {
            libraryId: lib.id,
            kind: 'series' as const,
            url: `${baseUrl}/api/libraries/${encodedLibId}/series?limit=100`,
          },
        ];
      });

      const results = await Promise.allSettled(
        tasks.map(async (task) => ({
          task,
          payload: await fetchJson(task.url, apiKey),
        })),
      );

      for (let i = 0; i < results.length; i += 1) {
        const result = results[i];
        const task = tasks[i];
        if (!result || !task) {
          continue;
        }
        if (result.status === 'rejected') {
          logger?.warn(
            {
              libraryId: task.libraryId,
              kind: task.kind,
              err: result.reason instanceof Error ? result.reason.message : 'Unknown error',
            },
            'Failed to fetch Audiobookshelf library collections or series',
          );
          continue;
        }

        const parsed = extractCollectionsFromPayload(
          result.value.payload,
          task.kind,
          task.libraryId,
        );
        const targetMap = task.kind === 'collection' ? collectionsMap : seriesMap;
        for (const entry of parsed) {
          if (!targetMap.has(entry.id)) {
            targetMap.set(entry.id, entry);
          }
        }
      }

      const collections = Array.from(collectionsMap.values()).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      const series = Array.from(seriesMap.values()).sort((a, b) =>
        a.name.localeCompare(b.name),
      );

      return {
        configured: true,
        collections,
        series,
      };
    },

    async fetchItem(itemId: string): Promise<AudiobookItem | null> {
      if (!isConfigured()) {
        return null;
      }
      const { baseUrl, apiKey } = getValidatedCredentials();
      const response = await fetchImpl(
        `${baseUrl}/api/items/${encodeURIComponent(itemId)}?expanded=1`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(API_TIMEOUT_MS),
        },
      );
      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`Audiobookshelf item responded with status ${response.status}`);
      }
      const raw: unknown = await response.json();
      if (!isRecord(raw) || raw['mediaType'] !== 'book') {
        return null;
      }
      return normalizeLibraryItem(raw, asNonEmptyString(raw['libraryId']) ?? 'unknown');
    },

    async fetchCover(itemId: string): Promise<AudiobookCoverPayload | null> {
      if (!isConfigured()) {
        return null;
      }

      const { baseUrl, apiKey } = getValidatedCredentials();
      const response = await fetchImpl(
        `${baseUrl}/api/items/${encodeURIComponent(itemId)}/cover`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(API_TIMEOUT_MS),
        },
      );

      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`Audiobookshelf cover responded with status ${response.status}`);
      }

      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader) {
        const declared = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declared) && declared > MAX_COVER_BYTES) {
          throw new Error('Audiobookshelf cover exceeds maximum allowed size');
        }
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > MAX_COVER_BYTES) {
        throw new Error('Audiobookshelf cover exceeds maximum allowed size');
      }

      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
      return { buffer, contentType };
    },

    async fetchDownloadStream(
      itemId: string,
      options?: { readonly signal?: AbortSignal },
    ): Promise<AudiobookDownloadStreamPayload | null> {
      if (!isConfigured()) {
        return null;
      }
      const { baseUrl, apiKey } = getValidatedCredentials();
      return openDownloadStream(
        `${baseUrl}/api/items/${encodeURIComponent(itemId)}/download`,
        apiKey,
        `audiobook-${itemId}.zip`,
        options?.signal,
      );
    },
  };
}
