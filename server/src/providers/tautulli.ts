import { z } from 'zod';
import {
  UserStatsResponseSchema,
  type AuthUser,
  type PlayerStat,
  type RecentPlayItem,
  type UserStatsResponse,
  type WatchHistoryItem,
  type WatchHistoryResponse,
  WatchHistoryResponseSchema,
  type WatchTimeBucket,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { validateServiceUrl } from '../security/ssrf.js';
import type { WatchedTmdbTitle } from './types.js';

const TMDB_GUID = /^(?:com\.plexapp\.agents\.)?(?:themoviedb|tmdb):\/\/(\d+)/;
const TAUTULLI_API_PATH = '/api/v2';

export const TAUTULLI_PROBE = {
  path: (values: Readonly<Record<string, string>>): string =>
    `${TAUTULLI_API_PATH}?${new URLSearchParams({
      apikey: values['TAUTULLI_API_KEY'] ?? '',
      cmd: 'get_history',
      length: '1',
    }).toString()}`,
  headers: (): Readonly<Record<string, string>> => ({}),
} as const;

/** Pulls the TMDb id from an old-agent (`...themoviedb://123?lang=en`) or new-style (`tmdb://123`) guid. */
export function parseTmdbGuid(guid: string | null | undefined): number | null {
  if (!guid) {
    return null;
  }
  const match = TMDB_GUID.exec(guid.trim());
  if (!match?.[1]) {
    return null;
  }
  const id = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export interface TautulliStatsClient {
  /**
   * The viewer's most recently watched distinct movies and shows that carry a TMDb id, newest first.
   * A user without a Plex link, or an unconfigured Tautulli, yields an empty list without a request.
   */
  recentWatchedTmdb(user: AuthUser, limit: number): Promise<WatchedTmdbTitle[]>;
  getHistoryForUser(
    user: AuthUser,
    page: { readonly start: number; readonly length: number },
  ): Promise<WatchHistoryResponse>;
  getStatsForUser(
    user: AuthUser,
    options?: { readonly bypassCache?: boolean },
  ): Promise<UserStatsResponse>;
  clearCache(): void;
}

export interface CreateTautulliClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: { warn(obj: Record<string, unknown>, msg: string): void };
}

interface CacheEntry {
  readonly value: UserStatsResponse;
  readonly expiresAt: number;
}

const TAUTULLI_TIMEOUT_MS = 10_000;
const TOP_PLAYERS_LIMIT = 6;
const HISTORY_LENGTH = 15;
const MAX_CACHE_ENTRIES = 256;
const MAX_RECENT_TITLES = 100;
const MAX_RECENT_HISTORY_ROWS = 300;
const RECENT_HISTORY_ROW_FACTOR = 4;
const METADATA_CONCURRENCY = 3;
const MAX_METADATA_CACHE_ENTRIES = 2000;
const METADATA_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NEGATIVE_METADATA_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export class TautulliHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TautulliHttpError';
    this.status = status;
  }
}

const RawMetadataSchema = z.object({
  guids: z.array(z.string()).optional().default([]),
});

const TautulliEnvelopeSchema = z.object({
  response: z.object({
    result: z.string(),
    message: z.string().nullable().optional(),
    data: z.unknown(),
  }),
});

const RawWatchTimeBucketSchema = z.object({
  query_days: z.coerce.number().int().nonnegative(),
  total_plays: z.coerce.number().nonnegative().optional().default(0).transform((n) => Math.round(n)),
  total_time: z.coerce.number().nonnegative().optional().default(0).transform((n) => Math.round(n)),
});

const RawPlayerStatSchema = z.object({
  player_name: z.string().optional().default('Unknown'),
  platform_name: z.string().optional(),
  platform: z.string().optional(),
  total_plays: z.coerce.number().nonnegative().optional().default(0).transform((n) => Math.round(n)),
});

const RawHistoryItemSchema = z.object({
  title: z.string().optional().default(''),
  full_title: z.string().optional(),
  grandparent_title: z.string().nullable().optional(),
  media_type: z.string().optional().default('unknown'),
  year: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((val): number | null => {
      if (val === null || val === undefined || val === '') {
        return null;
      }
      const num = typeof val === 'number' ? val : Number(val);
      return Number.isInteger(num) && num > 0 ? num : null;
    }),
  date: z.coerce.number().nonnegative().optional().default(0),
  duration: z.coerce.number().nonnegative().optional().default(0).transform((n) => Math.round(n)),
  watched_status: z.coerce
    .number()
    .optional()
    .default(0)
    .transform((n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)),
  player: z.string().optional().default('Unknown'),
  guid: z.string().nullable().optional(),
  grandparent_guid: z.string().nullable().optional(),
  rating_key: z.union([z.number(), z.string()]).nullable().optional(),
  grandparent_rating_key: z.union([z.number(), z.string()]).nullable().optional(),
});

const RawHistoryDataSchema = z.object({
  data: z.array(RawHistoryItemSchema).optional().default([]),
});

const MAX_HISTORY_PAGE = 50;

const RawPagedHistoryItemSchema = RawHistoryItemSchema.extend({
  row_id: z.union([z.number(), z.string()]).nullable().optional(),
  percent_complete: z.coerce
    .number()
    .optional()
    .default(0)
    .transform((n) => (Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0)),
});

const RawPagedHistorySchema = z.object({
  data: z.array(RawPagedHistoryItemSchema).optional().default([]),
  recordsFiltered: z.coerce.number().nonnegative().optional().default(0),
});

function redactSecret(message: string, secret: string): string {
  let sanitized = message.replace(/apikey=[^&\s]+/gi, 'apikey=[REDACTED]');
  if (secret) {
    sanitized = sanitized.split(secret).join('[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      sanitized = sanitized.split(encoded).join('[REDACTED]');
    }
  }
  return sanitized;
}

export function createTautulliClient(options: CreateTautulliClientOptions): TautulliStatsClient {
  const { config } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const logWarn = (obj: Record<string, unknown>, msg: string): void => {
    options.logger?.warn(obj, msg);
  };
  const cache = new Map<string, CacheEntry>();
  const tmdbByRatingKey = new Map<string, { readonly tmdbId: number | null; readonly expiresAt: number }>();

  function setMetadataCache(ratingKey: string, tmdbId: number | null, ttlMs: number): void {
    if (tmdbByRatingKey.size >= MAX_METADATA_CACHE_ENTRIES) {
      const oldest = tmdbByRatingKey.keys().next().value;
      if (oldest !== undefined) {
        tmdbByRatingKey.delete(oldest);
      }
    }
    tmdbByRatingKey.set(ratingKey, { tmdbId, expiresAt: Date.now() + ttlMs });
  }

  async function resolveTmdbByRatingKey(
    baseUrl: string,
    apiKey: string,
    ratingKey: string,
    title: string,
  ): Promise<number | null> {
    const cached = tmdbByRatingKey.get(ratingKey);
    if (cached) {
      if (cached.expiresAt > Date.now()) {
        // Re-insert so the map stays in least-recently-used order.
        tmdbByRatingKey.delete(ratingKey);
        tmdbByRatingKey.set(ratingKey, cached);
        return cached.tmdbId;
      }
      tmdbByRatingKey.delete(ratingKey);
    }
    let tmdbId: number | null;
    try {
      const raw = await callTautulliCommand(baseUrl, apiKey, 'get_metadata', '', { rating_key: ratingKey });
      const meta = RawMetadataSchema.parse(raw);
      tmdbId = null;
      for (const guid of meta.guids) {
        const parsed = parseTmdbGuid(guid);
        if (parsed !== null) {
          tmdbId = parsed;
          break;
        }
      }
    } catch (err) {
      if (err instanceof TautulliHttpError && err.status === 400) {
        // HTTP 400 indicates a permanently unknown rating key in Tautulli; cache the miss.
        setMetadataCache(ratingKey, null, NEGATIVE_METADATA_CACHE_TTL_MS);
        logWarn(
          {
            ratingKey,
            title,
            cachedForMs: NEGATIVE_METADATA_CACHE_TTL_MS,
            err: redactSecret(err.message, apiKey),
          },
          'Tautulli metadata lookup failed; skipping title for recommendations',
        );
        return null;
      }
      // Transient failures are not cached so they can be retried on the next load.
      logWarn(
        { ratingKey, title, err: err instanceof Error ? redactSecret(err.message, apiKey) : 'Unknown error' },
        'Tautulli metadata lookup failed; skipping title for recommendations',
      );
      return null;
    }
    setMetadataCache(ratingKey, tmdbId, METADATA_CACHE_TTL_MS);
    return tmdbId;
  }

  async function callTautulliCommand(
    baseUrl: string,
    apiKey: string,
    cmd: string,
    userId: string,
    extraParams: Record<string, string> = {},
  ): Promise<unknown> {
    const params = new URLSearchParams({
      apikey: apiKey,
      cmd,
      ...(userId.length > 0 ? { user_id: userId } : {}),
      ...extraParams,
    });
    const url = `${baseUrl}${TAUTULLI_API_PATH}?${params.toString()}`;

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(TAUTULLI_TIMEOUT_MS),
      });
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : 'Network error';
      throw new Error(`Tautulli request failed for ${cmd}: ${redactSecret(rawMessage, apiKey)}`);
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new TautulliHttpError(response.status, `Tautulli ${cmd} returned HTTP ${response.status}`);
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new Error(`Tautulli ${cmd} returned invalid JSON`);
    }

    const envelope = TautulliEnvelopeSchema.safeParse(rawJson);
    if (!envelope.success) {
      throw new Error(`Tautulli ${cmd} returned malformed response envelope`);
    }

    if (envelope.data.response.result !== 'success') {
      const detail = envelope.data.response.message
        ? redactSecret(envelope.data.response.message, apiKey)
        : 'non-success result';
      throw new Error(`Tautulli ${cmd} failed: ${detail}`);
    }

    return envelope.data.response.data;
  }

  return {
    async getHistoryForUser(
      user: AuthUser,
      page: { readonly start: number; readonly length: number },
    ): Promise<WatchHistoryResponse> {
      const rawUrl = config.tautulliUrl.trim();
      const apiKey = config.tautulliApiKey.trim();
      if (!rawUrl || !apiKey) {
        return { configured: false, reason: 'Tautulli integration is not configured' };
      }
      const plexUserId = user.plexUserId;
      if (plexUserId === null) {
        return { configured: false, reason: 'Tautulli stats need a Plex-linked account' };
      }
      const validation = validateServiceUrl(rawUrl);
      if (!validation.ok || !validation.url) {
        throw new Error('Invalid TAUTULLI_URL configuration');
      }
      const baseUrl = validation.url.toString().replace(/\/+$/, '');
      const start = Math.max(0, Math.floor(page.start));
      const length = Math.min(MAX_HISTORY_PAGE, Math.max(1, Math.floor(page.length)));

      const raw = await callTautulliCommand(baseUrl, apiKey, 'get_history', plexUserId, {
        start: String(start),
        length: String(length),
        order_column: 'date',
        order_dir: 'desc',
      });
      const parsed = RawPagedHistorySchema.parse(raw);
      const items: WatchHistoryItem[] = parsed.data.map((item, idx) => ({
        id: item.row_id !== undefined && item.row_id !== null ? String(item.row_id) : `${item.date}-${start + idx}`,
        title: item.full_title && item.full_title.length > 0 ? item.full_title : item.title,
        mediaType: item.media_type,
        date: new Date(item.date * 1000).toISOString(),
        durationSeconds: item.duration,
        percentComplete: item.percent_complete,
      }));
      return WatchHistoryResponseSchema.parse({
        configured: true,
        items,
        hasMore: start + parsed.data.length < parsed.recordsFiltered,
        // A missing recordsFiltered parses as 0: never report a total smaller than the rows returned.
        ...(parsed.recordsFiltered >= start + parsed.data.length || parsed.data.length === 0
          ? { total: Math.floor(parsed.recordsFiltered) }
          : {}),
      });
    },

    async recentWatchedTmdb(user: AuthUser, limit: number): Promise<WatchedTmdbTitle[]> {
      const rawUrl = config.tautulliUrl.trim();
      const apiKey = config.tautulliApiKey.trim();
      const plexUserId = user.plexUserId;
      if (!rawUrl || !apiKey || plexUserId === null) {
        return [];
      }
      const validation = validateServiceUrl(rawUrl);
      if (!validation.ok || !validation.url) {
        throw new Error('Invalid TAUTULLI_URL configuration');
      }
      const baseUrl = validation.url.toString().replace(/\/+$/, '');
      const wanted = Math.min(MAX_RECENT_TITLES, Math.max(1, Math.floor(limit)));
      // Episodes of one show collapse into a single title, so read well past `wanted` rows.
      const rows = Math.min(MAX_RECENT_HISTORY_ROWS, wanted * RECENT_HISTORY_ROW_FACTOR);
      const raw = await callTautulliCommand(baseUrl, apiKey, 'get_history', plexUserId, {
        length: String(rows),
        order_column: 'date',
        order_dir: 'desc',
      });
      const parsed = RawHistoryDataSchema.parse(raw);

      // Distinct history entries (one per movie or show), newest first, TMDb id known or not yet.
      interface Pending {
        readonly mediaType: 'movie' | 'tv';
        readonly title: string;
        readonly watchedAt: string;
        readonly ratingKey: string | null;
        readonly tmdbId: number | null;
      }
      const seenEntries = new Set<string>();
      const pending: Pending[] = [];
      for (const item of parsed.data) {
        let mediaType: 'movie' | 'tv';
        let tmdbId: number | null;
        let title: string;
        let ratingKey: string | null;
        if (item.media_type === 'movie') {
          mediaType = 'movie';
          tmdbId = parseTmdbGuid(item.guid);
          title = item.title;
          ratingKey = item.rating_key === null || item.rating_key === undefined ? null : String(item.rating_key);
        } else if (item.media_type === 'episode') {
          mediaType = 'tv';
          tmdbId = parseTmdbGuid(item.grandparent_guid);
          title = item.grandparent_title ?? item.title;
          ratingKey =
            item.grandparent_rating_key === null || item.grandparent_rating_key === undefined
              ? null
              : String(item.grandparent_rating_key);
        } else {
          continue;
        }
        if (title.trim().length === 0 || (tmdbId === null && ratingKey === null)) {
          continue;
        }
        const entryKey = tmdbId !== null ? `${mediaType}:${tmdbId}` : `rk:${mediaType}:${ratingKey}`;
        if (seenEntries.has(entryKey)) {
          continue;
        }
        seenEntries.add(entryKey);
        pending.push({
          mediaType,
          title: title.trim(),
          watchedAt: new Date(item.date * 1000).toISOString(),
          ratingKey,
          tmdbId,
        });
      }

      // New-agent guids (`plex://...`) carry no TMDb id; resolve those through get_metadata, only as
      // far down the list as needed to fill `wanted`, a few at a time.
      const seen = new Set<string>();
      const titles: WatchedTmdbTitle[] = [];
      let cursor = 0;
      while (cursor < pending.length && titles.length < wanted) {
        // Never look up more than are still missing, nor more than the concurrency cap.
        const chunk = pending.slice(cursor, cursor + Math.min(METADATA_CONCURRENCY, wanted - titles.length));
        cursor += chunk.length;
        const resolved = await Promise.all(
          chunk.map(async (entry) => {
            if (entry.tmdbId !== null || entry.ratingKey === null) {
              return entry.tmdbId;
            }
            return resolveTmdbByRatingKey(baseUrl, apiKey, entry.ratingKey, entry.title);
          }),
        );
        for (const [index, entry] of chunk.entries()) {
          const tmdbId = resolved[index] ?? null;
          if (tmdbId === null || titles.length >= wanted) {
            continue;
          }
          const key = `${entry.mediaType}:${tmdbId}`;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          titles.push({ tmdbId, mediaType: entry.mediaType, title: entry.title, watchedAt: entry.watchedAt });
        }
      }
      return titles;
    },

    async getStatsForUser(
      user: AuthUser,
      reqOptions?: { readonly bypassCache?: boolean },
    ): Promise<UserStatsResponse> {
      const rawUrl = config.tautulliUrl.trim();
      const apiKey = config.tautulliApiKey.trim();

      if (!rawUrl || !apiKey) {
        return {
          configured: false,
          reason: 'Tautulli integration is not configured',
        };
      }

      const validation = validateServiceUrl(rawUrl);
      if (!validation.ok || !validation.url) {
        throw new Error('Invalid TAUTULLI_URL configuration');
      }

      const plexUserId = user.plexUserId;
      if (plexUserId === null) {
        return { configured: false, reason: 'Tautulli stats need a Plex-linked account' };
      }

      if (reqOptions?.bypassCache !== true) {
        const cached = cache.get(plexUserId);
        if (cached) {
          if (Date.now() < cached.expiresAt) {
            return cached.value;
          }
          cache.delete(plexUserId);
        }
      }

      const baseUrl = validation.url.toString().replace(/\/+$/, '');

      const [watchTimeRaw, playerStatsRaw, historyRaw] = await Promise.all([
        callTautulliCommand(baseUrl, apiKey, 'get_user_watch_time_stats', plexUserId, {
          query_days: '1,7,30,0',
        }),
        callTautulliCommand(baseUrl, apiKey, 'get_user_player_stats', plexUserId),
        callTautulliCommand(baseUrl, apiKey, 'get_history', plexUserId, {
          length: String(HISTORY_LENGTH),
        }),
      ]);

      const parsedWatchTime = z.array(RawWatchTimeBucketSchema).parse(watchTimeRaw);
      const watchTime: WatchTimeBucket[] = parsedWatchTime.map((item) => ({
        queryDays: item.query_days,
        totalPlays: item.total_plays,
        totalTimeSeconds: item.total_time,
      }));

      const parsedPlayers = z.array(RawPlayerStatSchema).parse(playerStatsRaw);
      const topPlayers: PlayerStat[] = parsedPlayers
        .map((item) => ({
          playerName: item.player_name,
          platform: item.platform_name ?? item.platform ?? 'Unknown',
          totalPlays: item.total_plays,
        }))
        .sort((a, b) => b.totalPlays - a.totalPlays)
        .slice(0, TOP_PLAYERS_LIMIT);

      const parsedHistory = RawHistoryDataSchema.parse(historyRaw);
      const recentHistory: RecentPlayItem[] = parsedHistory.data.map((item) => ({
        title: item.title,
        fullTitle: item.full_title && item.full_title.length > 0 ? item.full_title : item.title,
        mediaType: item.media_type,
        year: item.year,
        playedAt: new Date(item.date * 1000).toISOString(),
        durationSeconds: item.duration,
        watchedStatus: item.watched_status,
        player: item.player,
      }));

      const result = UserStatsResponseSchema.parse({
        configured: true,
        username: user.username,
        watchTime,
        topPlayers,
        recentHistory,
        fetchedAt: new Date().toISOString(),
      });

      if (!cache.has(plexUserId) && cache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) {
          cache.delete(oldestKey);
        }
      }
      cache.set(plexUserId, {
        value: result,
        expiresAt: Date.now() + config.tautulliCacheTtlMs,
      });

      return result;
    },

    clearCache(): void {
      cache.clear();
      tmdbByRatingKey.clear();
    },
  };
}
