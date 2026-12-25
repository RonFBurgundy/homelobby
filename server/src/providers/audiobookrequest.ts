import { z } from 'zod';
import { UpstreamError, createUpstreamClient } from './upstreamClient.js';
import type { BookSearchResult } from '@homelobby/shared';

/**
 * AudioBookRequest (ABR) client. One service API key (`Authorization: Bearer`); ABR attributes every
 * request to the key's owner, so Home Lobby keeps the real requester in its own request record.
 * Every response is parsed through a whitelist schema: unknown upstream fields never leave this file.
 */

const DEFAULT_TIMEOUT_MS = 15_000;
/** Audible lookups behind ABR's search are slow. */
const SEARCH_TIMEOUT_MS = 25_000;
const MAX_NOTE_LENGTH = 2000;

export const AUDIOBOOKREQUEST_PROBE = {
  path: '/api/requests/manual',
  headers: (values: Readonly<Record<string, string>>): Readonly<Record<string, string>> => ({
    Authorization: `Bearer ${values['AUDIOBOOKREQUEST_API_KEY'] ?? ''}`,
  }),
} as const;

const AsinSchema = z.string().min(1).max(32);

const BookSchema = z.object({
  asin: AsinSchema,
  title: z.string(),
  authors: z.array(z.string()).default([]),
  narrators: z.array(z.string()).default([]),
  cover_image: z.string().nullable().optional(),
  release_date: z.string().nullable().optional(),
  fulfilled: z.boolean().optional(),
});

/** `GET /api/search` rows: the book plus who has requested it already. */
const SearchRowSchema = z.object({ book: BookSchema });
const SearchResponseSchema = z.array(SearchRowSchema);

/** `GET /api/requests` and `POST /api/requests/{asin}` rows. */
const RequestRowSchema = z.object({ book: BookSchema });
const RequestListSchema = z.array(RequestRowSchema);

const ManualRequestSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  authors: z.array(z.string()).default([]),
  user_username: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
  fulfilled: z.boolean().optional(),
});
const ManualRequestListSchema = z.array(ManualRequestSchema);

export type AudiobookRequestFilter = 'all' | 'fulfilled' | 'not_fulfilled';

export interface AudiobookRequestEntry {
  readonly asin: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly fulfilled: boolean;
}

export interface AudiobookRequestManualEntry {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly fulfilled: boolean;
}

export type AudiobookRequestCreateOutcome = 'created' | 'already_requested' | 'not_found';
export type AudiobookRequestNoteOutcome = 'ok' | 'forbidden';

export interface AudiobookRequestClient {
  readonly isConfigured: boolean;
  /** Audible metadata search, page-based from 0; rows are keyed by ASIN. */
  search(query: string, page?: number): Promise<BookSearchResult[]>;
  createRequest(asin: string): Promise<AudiobookRequestCreateOutcome>;
  /** Requests a title ABR could not find by ASIN. Returns every manual request ABR now holds. */
  createManualRequest(input: {
    readonly title: string;
    readonly author: string;
    readonly narrator?: string;
  }): Promise<AudiobookRequestManualEntry[]>;
  listRequests(filter: AudiobookRequestFilter): Promise<AudiobookRequestEntry[]>;
  listManualRequests(): Promise<AudiobookRequestManualEntry[]>;
  deleteRequest(asin: string): Promise<void>;
  /** Admin-only upstream: a service key without admin rights gets `forbidden`. */
  setNote(asin: string, note: string): Promise<AudiobookRequestNoteOutcome>;
  health(): Promise<boolean>;
}

/** An upstream failure. The message never carries the URL, the key or the upstream body. */
export class AudiobookRequestError extends UpstreamError {
  constructor(message: string, status: number | null = null) {
    super(message, status, 'AudioBookRequest');
    this.name = 'AudiobookRequestError';
  }
}

export interface CreateAudiobookRequestClientOptions {
  /** Already SSRF-validated, no trailing slash; '' means not configured. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
}

function publishYear(releaseDate: string | null | undefined): number | null {
  if (!releaseDate) return null;
  const year = Number.parseInt(releaseDate.slice(0, 4), 10);
  return Number.isInteger(year) && year >= 1000 && year <= 2200 ? year : null;
}

export function createAudiobookRequestClient(
  options: CreateAudiobookRequestClientOptions,
): AudiobookRequestClient {
  const { baseUrl, apiKey } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const isConfigured = baseUrl !== '' && apiKey !== '';

  const upstream = createUpstreamClient({
    label: 'AudioBookRequest',
    baseUrl,
    isConfigured: () => isConfigured,
    authHeaders: () => AUDIOBOOKREQUEST_PROBE.headers({ AUDIOBOOKREQUEST_API_KEY: apiKey }),
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    fetchImpl,
    makeError: (message, status) => new AudiobookRequestError(message, status),
  });
  const { call, readJsonOrThrow: readJson } = upstream;

  const toManual = (rows: z.infer<typeof ManualRequestListSchema>): AudiobookRequestManualEntry[] =>
    rows.map((row) => ({
      id: row.id,
      title: row.title,
      authors: row.authors,
      fulfilled: row.fulfilled === true,
    }));

  return {
    isConfigured,

    async search(query, page = 0) {
      const response = await call('GET', '/api/search', {
        query: { q: query, num_results: '10', page: String(Math.max(0, Math.trunc(page))) },
        timeoutMs: SEARCH_TIMEOUT_MS,
      });
      const rows = await readJson(response, SearchResponseSchema);
      return rows.map(({ book }): BookSearchResult => ({
        externalId: book.asin,
        title: book.title,
        authors: book.authors,
        publishYear: publishYear(book.release_date),
        isbn: null,
        coverUrl: book.cover_image ?? null,
        provider: 'audiobookrequest',
      }));
    },

    async createRequest(asin) {
      const response = await call('POST', `/api/requests/${encodeURIComponent(asin)}`);
      if (response.status === 409) return 'already_requested';
      if (response.status === 404) return 'not_found';
      await readJson(response, RequestRowSchema);
      return 'created';
    },

    async createManualRequest(input) {
      const response = await call('POST', '/api/requests/manual', {
        body: {
          title: input.title,
          author: input.author,
          ...(input.narrator ? { narrator: input.narrator } : {}),
        },
      });
      return toManual(await readJson(response, ManualRequestListSchema));
    },

    async listRequests(filter) {
      const response = await call('GET', '/api/requests', { query: { filter } });
      const rows = await readJson(response, RequestListSchema);
      return rows.map(({ book }) => ({
        asin: book.asin,
        title: book.title,
        authors: book.authors,
        // The filter decides: `fulfilled` rows are fulfilled even if the book flag lags.
        fulfilled: filter === 'fulfilled' || book.fulfilled === true,
      }));
    },

    async listManualRequests() {
      const response = await call('GET', AUDIOBOOKREQUEST_PROBE.path);
      return toManual(await readJson(response, ManualRequestListSchema));
    },

    async deleteRequest(asin) {
      const response = await call('DELETE', `/api/requests/${encodeURIComponent(asin)}`);
      if (!response.ok && response.status !== 404) {
        throw new AudiobookRequestError(
          `AudioBookRequest returned HTTP ${response.status}`,
          response.status,
        );
      }
    },

    async setNote(asin, note) {
      const response = await call('PUT', `/api/requests/${encodeURIComponent(asin)}/note`, {
        body: { note: note.slice(0, MAX_NOTE_LENGTH) },
      });
      if (response.status === 403) return 'forbidden';
      if (!response.ok) {
        throw new AudiobookRequestError(
          `AudioBookRequest returned HTTP ${response.status}`,
          response.status,
        );
      }
      return 'ok';
    },

    async health() {
      if (!isConfigured) return false;
      try {
        const response = await call('GET', '/api/health');
        return response.ok;
      } catch (err) {
        if (err instanceof AudiobookRequestError) return false;
        throw err;
      }
    },
  };
}
