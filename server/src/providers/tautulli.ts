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

export interface TautulliStatsClient {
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
}

interface CacheEntry {
  readonly value: UserStatsResponse;
  readonly expiresAt: number;
}

const TAUTULLI_TIMEOUT_MS = 10_000;
const TOP_PLAYERS_LIMIT = 6;
const HISTORY_LENGTH = 15;
const MAX_CACHE_ENTRIES = 256;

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
});

const RawHistoryDataSchema = z.object({
  data: z.array(RawHistoryItemSchema).optional().default([]),
});

const MAX_HISTORY_PAGE = 50;

const RawPagedHistoryItemSchema = RawHistoryItemSchema.extend({
  row_id: z.union([z.number(), z.string()]).optional(),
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
  const cache = new Map<string, CacheEntry>();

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
      user_id: userId,
      ...extraParams,
    });
    const url = `${baseUrl}/api/v2?${params.toString()}`;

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
      throw new Error(`Tautulli ${cmd} returned HTTP ${response.status}`);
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
        id: item.row_id !== undefined ? String(item.row_id) : `${item.date}-${start + idx}`,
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
      });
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
    },
  };
}
