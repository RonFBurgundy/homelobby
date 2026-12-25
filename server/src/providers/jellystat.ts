import { z } from 'zod';
import {
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
  type AuthUser,
  type PlayerStat,
  type RecentPlayItem,
  type UserStatsResponse,
  type WatchHistoryItem,
  type WatchHistoryResponse,
  type WatchTimeBucket,
} from '@homelobby/shared';
import { validateServiceUrl } from '../security/ssrf.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import type { PersonalStatsProvider } from '../services/stats/types.js';

const JELLYSTAT_ACTIVITY_PATH = '/History/Activity';

export const JELLYSTAT_PROBE = {
  path: `${JELLYSTAT_ACTIVITY_PATH}?${new URLSearchParams({
    page: '1',
    pageSize: '1',
    orderBy: 'DateCreated desc',
    groupResults: 'true',
  }).toString()}`,
  headers: (values: Readonly<Record<string, string>>): Readonly<Record<string, string>> => ({
    'x-api-token': values['JELLYSTAT_API_KEY'] ?? '',
  }),
} as const;

/**
 * Jellystat v2 (`JellyStat/JellyStat-API-Core`) client for a user's own watch statistics.
 *
 * Auth is the `x-api-token` header. A server-wide key sees EVERY user's plays, so the signed-in
 * user's Jellyfin id is sent as a Gridify `filter` AND every row is checked against it again here:
 * a row for anyone else is dropped and never leaves this file.
 *
 * Verified from the v2 source: `GET /History/Activity` (Gridify `page` 1-based, `pageSize`,
 * `orderBy`, `filter`; `groupResults`), `GET /Stats/UserStats` (`days`, same Gridify params), the
 * `{ count, data }` paging envelope, `Activity.Duration` in seconds, `RuntimeTicks` in 100 ns
 * ticks, and `GET /health`. NOT verified against a running instance: the exact filter syntax
 * (`UserId=<id>`), the casing of JSON keys (handled by lower-casing every key), and whether
 * `Activity.UserId` is stored without dashes (ids are compared normalised).
 */

const JELLYSTAT_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 256;
const HISTORY_LENGTH = 15;
const PLAYER_SAMPLE_ROWS = 100;
const TOP_PLAYERS_LIMIT = 6;
const MAX_HISTORY_PAGE = 50;
const MAX_RECENT_TITLES = 100;
const MAX_RECENT_ROWS = 300;
const RECENT_ROW_FACTOR = 4;
const USER_STATS_PAGE_SIZE = 100;
const WATCHED_RATIO = 0.9;
const TICKS_PER_SECOND = 10_000_000;
const QUERY_DAYS = [1, 7, 30, 0] as const;

export interface JellystatLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/** One distinct movie or show the user played, by Jellyfin item id, newest first. */
export interface JellystatWatchedItem {
  /** The movie's id, or the show's id for an episode (lowercase hex, no dashes). */
  readonly itemId: string;
  readonly mediaType: 'movie' | 'tv';
  readonly title: string;
  readonly watchedAt: string;
}

export interface JellystatClient extends PersonalStatsProvider {
  /** True when both the URL and the API key are set. */
  isConfigured(): boolean;
  /**
   * The viewer's most recently played distinct movies and shows, newest first. A user without a
   * Jellyfin identity, or an unconfigured Jellystat, yields an empty list without a request.
   */
  recentWatchedItems(user: AuthUser, limit: number): Promise<JellystatWatchedItem[]>;
}

export interface CreateJellystatClientOptions {
  readonly env: IntegrationEnv;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: JellystatLogger;
  readonly now?: () => number;
}

/** The Jellyfin user id (lowercase hex, no dashes) from a `jellyfin:<ServerId>:<UserId>` subject. */
export function jellyfinUserIdOf(user: AuthUser): string | null {
  if (user.authProvider !== 'jellyfin' || !user.subject) return null;
  const id = user.subject.split(':')[2];
  if (!id) return null;
  const normalised = id.replace(/-/g, '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(normalised) ? normalised : null;
}

const normaliseId = (id: string): string => id.replace(/-/g, '').toLowerCase();

/**
 * v2 is young: depending on the serializer the keys arrive as `playCount` or `PlayCount`. Every
 * key is lower-cased so the schemas below can name each field once.
 */
function lowerKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(lowerKeys);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) out[key.toLowerCase()] = lowerKeys(inner);
    return out;
  }
  return value;
}

const PagingSchema = z.object({
  count: z.coerce.number().nonnegative().optional().default(0),
  data: z.array(z.unknown()).optional().default([]),
});

const text = z.string().nullish();

const ActivityRowSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  userid: z.string().min(1),
  name: text,
  seriesname: text,
  seriesid: text,
  itemid: text,
  device: text,
  client: text,
  itemtype: text,
  fullname: text,
  datecreated: z.string().min(1),
  duration: z.coerce.number().nonnegative().optional().default(0),
  runtimeticks: z.coerce.number().nonnegative().optional().default(0),
});
type ActivityRow = z.infer<typeof ActivityRowSchema>;

const UserStatRowSchema = z.object({
  id: z.string().min(1),
  playcount: z.coerce.number().nonnegative().optional().default(0),
  playduration: z.coerce.number().nonnegative().optional().default(0),
});

/** A timestamp without a zone designator is a UTC database value, not local time. */
function toIso(raw: string): string | null {
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : `${raw}Z`;
  const ms = Date.parse(zoned);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function rowTitle(row: ActivityRow): string {
  const full = row.fullname?.trim() ?? '';
  if (full.length > 0) return full;
  const name = row.name?.trim() ?? '';
  const series = row.seriesname?.trim() ?? '';
  return series.length > 0 && name.length > 0 ? `${series} - ${name}` : name.length > 0 ? name : series;
}

function percentComplete(row: ActivityRow): number {
  const runtimeSeconds = row.runtimeticks / TICKS_PER_SECOND;
  if (runtimeSeconds <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((row.duration / runtimeSeconds) * 100)));
}

export function createJellystatClient(options: CreateJellystatClientOptions): JellystatClient {
  const { env } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const logWarn = (obj: Record<string, unknown>, msg: string): void => {
    options.logger?.warn(obj, msg);
  };
  const cache = new Map<string, { readonly value: UserStatsResponse; readonly expiresAt: number }>();

  function isConfigured(): boolean {
    return env.isSet('JELLYSTAT_URL') && env.isSet('JELLYSTAT_API_KEY');
  }

  function baseUrl(): string {
    const raw = env.get('JELLYSTAT_URL').replace(/\/+$/, '');
    const validation = validateServiceUrl(raw);
    if (!validation.ok) throw new Error(`Invalid JELLYSTAT_URL: ${validation.reason}`);
    return raw;
  }

  /** One authenticated GET; the key goes in the header only, never in a URL, error or log. */
  async function getJson(path: string, params: Record<string, string>): Promise<unknown> {
    const url = `${baseUrl()}${path}?${new URLSearchParams(params).toString()}`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          ...JELLYSTAT_PROBE.headers({ JELLYSTAT_API_KEY: env.get('JELLYSTAT_API_KEY') }),
          Accept: 'application/json',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(JELLYSTAT_TIMEOUT_MS),
      });
    } catch (err) {
      throw new Error(`Jellystat request to ${path} failed: ${err instanceof Error ? err.name : 'network error'}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Jellystat ${path} returned HTTP ${response.status}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error(`Jellystat ${path} returned invalid JSON`);
    }
    return lowerKeys(body);
  }

  async function fetchActivity(
    userId: string,
    page: { readonly page: number; readonly pageSize: number; readonly groupResults: boolean },
  ): Promise<{ readonly rows: ActivityRow[]; readonly count: number }> {
    const raw = await getJson(JELLYSTAT_ACTIVITY_PATH, {
      page: String(page.page),
      pageSize: String(page.pageSize),
      orderBy: 'DateCreated desc',
      filter: `UserId=${userId}`,
      groupResults: String(page.groupResults),
    });
    const paging = PagingSchema.safeParse(raw);
    if (!paging.success) throw new Error('Jellystat returned an unexpected activity page');
    const rows: ActivityRow[] = [];
    let foreign = 0;
    let malformed = 0;
    for (const entry of paging.data.data) {
      const parsed = ActivityRowSchema.safeParse(entry);
      if (!parsed.success) {
        malformed += 1;
      } else if (normaliseId(parsed.data.userid) !== userId) {
        // A server-wide key returns other users' plays if the filter was not honoured.
        foreign += 1;
      } else {
        rows.push(parsed.data);
      }
    }
    if (foreign > 0 || malformed > 0) {
      logWarn({ foreign, malformed }, 'Jellystat activity page held rows that were dropped');
    }
    return { rows, count: paging.data.count };
  }

  async function fetchWatchTime(userId: string, days: number): Promise<WatchTimeBucket> {
    const raw = await getJson('/Stats/UserStats', {
      days: String(days),
      page: '1',
      pageSize: String(USER_STATS_PAGE_SIZE),
      filter: `Id=${userId}`,
    });
    const paging = PagingSchema.safeParse(raw);
    if (!paging.success) throw new Error('Jellystat returned an unexpected user stats page');
    for (const entry of paging.data.data) {
      const row = UserStatRowSchema.safeParse(entry);
      if (row.success && normaliseId(row.data.id) === userId) {
        return {
          queryDays: days,
          totalPlays: Math.round(row.data.playcount),
          totalTimeSeconds: Math.round(row.data.playduration),
        };
      }
    }
    return { queryDays: days, totalPlays: 0, totalTimeSeconds: 0 };
  }

  return {
    isConfigured,

    async getStatsForUser(user, reqOptions): Promise<UserStatsResponse> {
      if (!isConfigured()) {
        return { configured: false, reason: 'Jellystat integration is not configured' };
      }
      baseUrl();
      const userId = jellyfinUserIdOf(user);
      if (userId === null) {
        return { configured: false, reason: 'Jellystat stats need a Jellyfin account' };
      }
      if (reqOptions?.bypassCache !== true) {
        const cached = cache.get(userId);
        if (cached) {
          if (now() < cached.expiresAt) return cached.value;
          cache.delete(userId);
        }
      }

      const [watchTime, activity] = await Promise.all([
        Promise.all(QUERY_DAYS.map((days) => fetchWatchTime(userId, days))),
        fetchActivity(userId, { page: 1, pageSize: PLAYER_SAMPLE_ROWS, groupResults: false }),
      ]);

      const players = new Map<string, PlayerStat>();
      for (const row of activity.rows) {
        const playerName = row.device?.trim() || 'Unknown';
        const platform = row.client?.trim() || 'Unknown';
        const key = `${playerName}\u0000${platform}`;
        const existing = players.get(key);
        players.set(key, { playerName, platform, totalPlays: (existing?.totalPlays ?? 0) + 1 });
      }
      const topPlayers = [...players.values()]
        .sort((a, b) => b.totalPlays - a.totalPlays)
        .slice(0, TOP_PLAYERS_LIMIT);

      const recentHistory: RecentPlayItem[] = [];
      for (const row of activity.rows.slice(0, HISTORY_LENGTH)) {
        const playedAt = toIso(row.datecreated);
        if (playedAt === null) continue;
        const title = row.name?.trim() || rowTitle(row);
        recentHistory.push({
          title,
          fullTitle: rowTitle(row),
          mediaType: (row.itemtype ?? 'unknown').toLowerCase(),
          year: null,
          playedAt,
          durationSeconds: Math.round(row.duration),
          watchedStatus: percentComplete(row) >= WATCHED_RATIO * 100 ? 1 : 0,
          player: row.device?.trim() || 'Unknown',
        });
      }

      const result = UserStatsResponseSchema.parse({
        configured: true,
        username: user.username,
        watchTime,
        topPlayers,
        recentHistory,
        fetchedAt: new Date(now()).toISOString(),
      });
      if (!cache.has(userId) && cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(userId, { value: result, expiresAt: now() + CACHE_TTL_MS });
      return result;
    },

    async getHistoryForUser(user, page): Promise<WatchHistoryResponse> {
      if (!isConfigured()) {
        return { configured: false, reason: 'Jellystat integration is not configured' };
      }
      baseUrl();
      const userId = jellyfinUserIdOf(user);
      if (userId === null) {
        return { configured: false, reason: 'Jellystat stats need a Jellyfin account' };
      }
      const length = Math.min(MAX_HISTORY_PAGE, Math.max(1, Math.floor(page.length)));
      const start = Math.max(0, Math.floor(page.start));
      // Jellystat pages by number, not offset; the client always steps `start` by `length`.
      const pageNumber = Math.floor(start / length) + 1;
      const activity = await fetchActivity(userId, { page: pageNumber, pageSize: length, groupResults: false });
      const items: WatchHistoryItem[] = [];
      for (const row of activity.rows) {
        const date = toIso(row.datecreated);
        if (date === null) continue;
        items.push({
          id: row.id,
          title: rowTitle(row),
          mediaType: (row.itemtype ?? 'unknown').toLowerCase(),
          date,
          durationSeconds: Math.round(row.duration),
          percentComplete: percentComplete(row),
        });
      }
      return WatchHistoryResponseSchema.parse({
        configured: true,
        items,
        hasMore: pageNumber * length < activity.count,
      });
    },

    async recentWatchedItems(user, limit): Promise<JellystatWatchedItem[]> {
      const userId = jellyfinUserIdOf(user);
      if (!isConfigured() || userId === null) return [];
      baseUrl();
      const wanted = Math.min(MAX_RECENT_TITLES, Math.max(1, Math.floor(limit)));
      // Grouped results hold one row per episode or movie; episodes of a show collapse below.
      const pageSize = Math.min(MAX_RECENT_ROWS, wanted * RECENT_ROW_FACTOR);
      const activity = await fetchActivity(userId, { page: 1, pageSize, groupResults: true });
      const seen = new Set<string>();
      const items: JellystatWatchedItem[] = [];
      for (const row of activity.rows) {
        const type = (row.itemtype ?? '').toLowerCase();
        let itemId: string | null | undefined;
        let mediaType: 'movie' | 'tv';
        let title: string;
        if (type === 'movie') {
          mediaType = 'movie';
          itemId = row.itemid;
          title = row.name?.trim() ?? '';
        } else if (type === 'episode') {
          mediaType = 'tv';
          itemId = row.seriesid;
          title = row.seriesname?.trim() || row.name?.trim() || '';
        } else {
          continue;
        }
        const watchedAt = toIso(row.datecreated);
        if (!itemId || title.length === 0 || watchedAt === null) continue;
        const id = normaliseId(itemId);
        const key = `${mediaType}:${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ itemId: id, mediaType, title, watchedAt });
        if (items.length >= wanted) break;
      }
      return items;
    },

    clearCache(): void {
      cache.clear();
    },
  };
}
