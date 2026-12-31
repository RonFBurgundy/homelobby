import type {
  ActivityFeedResponse,
  ActivityItem,
  ActivityKind,
  ActivitySourceStatus,
  ActivitySummary,
  ActivityUser,
  AuthUser,
} from '@homelobby/shared';
import type { ActivityLogger, ActivitySource, ActivitySourceRegistry } from './types.js';

export const ACTIVITY_SOURCE_TIMEOUT_MS = 8_000;
export const ACTIVITY_SERVER_CACHE_TTL_MS = 120_000;
export const ACTIVITY_SERVER_CACHE_MAX_ENTRIES = 20;
export const ACTIVITY_SERVER_CONCURRENCY = 4;
export const ACTIVITY_SERVER_PER_USER_LIMIT = 25;

export interface ActivityFeedQuery {
  readonly limit: number;
  readonly kinds?: readonly ActivityKind[];
  readonly services?: readonly string[];
}

export interface CreateActivityServiceOptions {
  readonly registry: ActivitySourceRegistry;
  readonly log: ActivityLogger;
  readonly timeoutMs?: number;
  readonly now?: () => number;
  readonly serverCacheTtlMs?: number;
  readonly concurrency?: number;
  readonly perUserLimit?: number;
}

export interface ActivityService {
  getFeed(user: AuthUser, q: ActivityFeedQuery): Promise<ActivityFeedResponse>;
  /**
   * Collects and merges recent activity across all supplied users.
   * `items` covers the recent window (bounded by `perUserLimit` per source per user). The
   * `summary` uses exact totals from sources with `countByKind`; other sources contribute
   * only their fetched items.
   */
  getServerFeed(users: readonly AuthUser[], q: ActivityFeedQuery): Promise<ActivityFeedResponse>;
}

interface ServerCacheEntry {
  readonly value: ActivityFeedResponse;
  readonly expiresAt: number;
}

/** Exact total reported by one source's `countByKind` for one user. */
interface SourceCount {
  readonly sourceId: string;
  readonly user: ActivityUser;
  readonly kind: ActivityKind;
  readonly serviceSlug: string;
  readonly count: number;
}

interface UserCollectionResult {
  readonly items: ActivityItem[];
  readonly sources: ActivitySourceStatus[];
  readonly counts: SourceCount[];
  /** Ids of the sources whose `countByKind` succeeded for this user. */
  readonly countedSourceIds: string[];
}

class ActivitySourceTimeoutError extends Error {
  constructor(sourceId: string, timeoutMs: number) {
    super(`Activity source ${sourceId} timed out after ${timeoutMs}ms`);
  }
}

function withTimeout<T>(sourceId: string, timeoutMs: number, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new ActivitySourceTimeoutError(sourceId, timeoutMs)),
      timeoutMs,
    );
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('Unknown error'));
      },
    );
  });
}

function toActivityUser(user: AuthUser): ActivityUser {
  return {
    id: user.id,
    username: user.username,
    thumb: user.thumb,
  };
}

function filterAndSortItems(
  items: readonly ActivityItem[],
  kindSet: ReadonlySet<ActivityKind> | null,
  serviceSet: ReadonlySet<string> | null,
): ActivityItem[] {
  const stamped: Array<{ readonly item: ActivityItem; readonly ts: number }> = [];
  for (const item of items) {
    if (kindSet !== null && !kindSet.has(item.kind)) continue;
    if (serviceSet !== null && !serviceSet.has(item.serviceSlug)) continue;
    const ts = Date.parse(item.occurredAt);
    if (Number.isNaN(ts)) continue;
    stamped.push({ item, ts });
  }
  stamped.sort((a, b) => {
    const diff = b.ts - a.ts;
    if (diff !== 0) return diff;
    return a.item.id.localeCompare(b.item.id);
  });
  return stamped.map((entry) => entry.item);
}

function countedKey(userId: number, sourceId: string): string {
  return `${userId}\0${sourceId}`;
}

/**
 * Summarises `items` plus exact `counts`. Items from a source that was counted for that user
 * (`countedKeys`) are left out, so nothing is counted twice.
 */
function buildSummary(
  items: readonly ActivityItem[],
  counts: readonly SourceCount[],
  countedKeys: ReadonlySet<string>,
  kindSet: ReadonlySet<ActivityKind> | null,
  serviceSet: ReadonlySet<string> | null,
): ActivitySummary {
  const kindCounts = new Map<ActivityKind, number>();
  const serviceCounts = new Map<string, number>();
  const userCounts = new Map<number, { user: ActivityUser; count: number }>();
  let total = 0;

  function add(kind: ActivityKind, serviceSlug: string, user: ActivityUser, count: number): void {
    total += count;
    kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + count);
    serviceCounts.set(serviceSlug, (serviceCounts.get(serviceSlug) ?? 0) + count);
    const existing = userCounts.get(user.id);
    if (existing !== undefined) {
      existing.count += count;
    } else {
      userCounts.set(user.id, { user, count });
    }
  }

  for (const item of items) {
    if (countedKeys.has(countedKey(item.user.id, item.sourceId))) continue;
    add(item.kind, item.serviceSlug, item.user, 1);
  }
  for (const entry of counts) {
    if (entry.count <= 0) continue;
    if (kindSet !== null && !kindSet.has(entry.kind)) continue;
    if (serviceSet !== null && !serviceSet.has(entry.serviceSlug)) continue;
    add(entry.kind, entry.serviceSlug, entry.user, entry.count);
  }

  const byKind = [...kindCounts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));

  const byService = [...serviceCounts.entries()]
    .map(([serviceSlug, count]) => ({ serviceSlug, count }))
    .sort((a, b) => b.count - a.count || a.serviceSlug.localeCompare(b.serviceSlug));

  const byUser = [...userCounts.values()].sort(
    (a, b) => b.count - a.count || a.user.id - b.user.id,
  );

  return {
    total,
    byKind,
    byService,
    byUser,
  };
}

function buildServerCacheKey(users: readonly AuthUser[], q: ActivityFeedQuery): string {
  const userIds = users
    .map((u) => u.id)
    .sort((a, b) => a - b)
    .join(',');
  const kinds = q.kinds !== undefined && q.kinds.length > 0 ? [...q.kinds].sort().join(',') : '';
  const services =
    q.services !== undefined && q.services.length > 0 ? [...q.services].sort().join(',') : '';
  return `${userIds}|${kinds}|${services}|${q.limit}`;
}

export function createActivityService(options: CreateActivityServiceOptions): ActivityService {
  const { registry, log } = options;
  const timeoutMs = options.timeoutMs ?? ACTIVITY_SOURCE_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const serverCacheTtlMs = options.serverCacheTtlMs ?? ACTIVITY_SERVER_CACHE_TTL_MS;
  const concurrency = Math.max(1, options.concurrency ?? ACTIVITY_SERVER_CONCURRENCY);
  const perUserLimit = options.perUserLimit ?? ACTIVITY_SERVER_PER_USER_LIMIT;

  const serverCache = new Map<string, ServerCacheEntry>();

  function selectSources(kindSet: ReadonlySet<ActivityKind> | null): ActivitySource[] {
    return registry.list().filter((source) => {
      if (!source.isConfigured()) return false;
      if (kindSet !== null && !source.kinds.some((k) => kindSet.has(k))) return false;
      return true;
    });
  }

  async function collectForUser(
    user: AuthUser,
    sources: readonly ActivitySource[],
    fetchLimit: number,
    kinds: readonly ActivityKind[] | undefined,
  ): Promise<UserCollectionResult> {
    const activityUser = toActivityUser(user);
    const [settled, counted] = await Promise.all([
      Promise.allSettled(
        sources.map((source) =>
          withTimeout(
            source.id,
            timeoutMs,
            source.list(user, {
              limit: fetchLimit,
              ...(kinds !== undefined && kinds.length > 0 ? { kinds } : {}),
            }),
          ),
        ),
      ),
      countForUser(user, sources),
    ]);

    const items: ActivityItem[] = [];
    const statuses: ActivitySourceStatus[] = [];

    settled.forEach((result, index) => {
      const source = sources[index];
      if (source === undefined) return;
      if (result.status === 'fulfilled') {
        statuses.push({ id: source.id, ok: true });
        for (const item of result.value) {
          items.push({
            ...item,
            sourceId: source.id,
            user: activityUser,
          });
        }
        return;
      }
      const message = result.reason instanceof Error ? result.reason.message : 'Unknown error';
      log.warn({ sourceId: source.id, err: message }, 'Activity source failed');
      statuses.push({ id: source.id, ok: false });
    });

    return { items, sources: statuses, ...counted };
  }

  async function countForUser(
    user: AuthUser,
    sources: readonly ActivitySource[],
  ): Promise<Pick<UserCollectionResult, 'counts' | 'countedSourceIds'>> {
    const activityUser = toActivityUser(user);
    const counts: SourceCount[] = [];
    const countedSourceIds: string[] = [];
    await Promise.all(
      sources.map(async (source) => {
        if (source.countByKind === undefined) return;
        try {
          const rows = await withTimeout(source.id, timeoutMs, source.countByKind(user));
          countedSourceIds.push(source.id);
          for (const row of rows) {
            counts.push({ ...row, sourceId: source.id, user: activityUser });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unknown error';
          log.warn(
            { sourceId: source.id, err: message },
            'Activity source count failed; counting fetched items instead',
          );
        }
      }),
    );
    return { counts, countedSourceIds };
  }

  function storeServerCache(key: string, value: ActivityFeedResponse): void {
    if (!serverCache.has(key) && serverCache.size >= ACTIVITY_SERVER_CACHE_MAX_ENTRIES) {
      const oldest = serverCache.keys().next().value;
      if (oldest !== undefined) serverCache.delete(oldest);
    }
    serverCache.delete(key);
    serverCache.set(key, { value, expiresAt: now() + serverCacheTtlMs });
  }

  return {
    async getFeed(user, q): Promise<ActivityFeedResponse> {
      const kindSet =
        q.kinds !== undefined && q.kinds.length > 0 ? new Set<ActivityKind>(q.kinds) : null;
      const serviceSet =
        q.services !== undefined && q.services.length > 0 ? new Set<string>(q.services) : null;

      const activeSources = selectSources(kindSet);
      const { items, sources, counts, countedSourceIds } = await collectForUser(
        user,
        activeSources,
        q.limit,
        q.kinds,
      );
      const filtered = filterAndSortItems(items, kindSet, serviceSet);
      const countedKeys = new Set(countedSourceIds.map((id) => countedKey(user.id, id)));
      const summary = buildSummary(filtered, counts, countedKeys, kindSet, serviceSet);

      return {
        scope: 'user',
        items: filtered.slice(0, q.limit),
        summary,
        sources,
      };
    },

    async getServerFeed(users, q): Promise<ActivityFeedResponse> {
      const cacheKey = buildServerCacheKey(users, q);
      const cached = serverCache.get(cacheKey);
      if (cached !== undefined) {
        if (now() < cached.expiresAt) return cached.value;
        serverCache.delete(cacheKey);
      }

      const kindSet =
        q.kinds !== undefined && q.kinds.length > 0 ? new Set<ActivityKind>(q.kinds) : null;
      const serviceSet =
        q.services !== undefined && q.services.length > 0 ? new Set<string>(q.services) : null;

      const activeSources = selectSources(kindSet);
      const results: Array<UserCollectionResult | undefined> = new Array<
        UserCollectionResult | undefined
      >(users.length);

      let cursor = 0;
      const workerCount = Math.min(concurrency, users.length);
      const workers: Array<Promise<void>> = [];
      for (let w = 0; w < workerCount; w += 1) {
        workers.push(
          (async (): Promise<void> => {
            while (cursor < users.length) {
              const index = cursor;
              cursor += 1;
              const target = users[index];
              if (target === undefined) continue;
              results[index] = await collectForUser(target, activeSources, perUserLimit, q.kinds);
            }
          })(),
        );
      }
      await Promise.all(workers);

      // Item ids are unique per user rather than globally, so deduplicate on (user.id, id).
      const seen = new Set<string>();
      const mergedItems: ActivityItem[] = [];
      const sourceOk = new Map<string, boolean>();
      const counts: SourceCount[] = [];
      const countedKeys = new Set<string>();

      for (const [index, result] of results.entries()) {
        const target = users[index];
        if (result === undefined || target === undefined) continue;
        counts.push(...result.counts);
        for (const id of result.countedSourceIds) countedKeys.add(countedKey(target.id, id));
        for (const status of result.sources) {
          const prev = sourceOk.get(status.id);
          sourceOk.set(status.id, prev === undefined ? status.ok : prev && status.ok);
        }
        for (const item of result.items) {
          const dedupeKey = `${item.user.id}\0${item.id}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          mergedItems.push(item);
        }
      }

      const sources: ActivitySourceStatus[] = [...sourceOk.entries()].map(([id, ok]) => ({
        id,
        ok,
      }));
      const filtered = filterAndSortItems(mergedItems, kindSet, serviceSet);
      const summary = buildSummary(filtered, counts, countedKeys, kindSet, serviceSet);

      const response: ActivityFeedResponse = {
        scope: 'server',
        items: filtered.slice(0, q.limit),
        summary,
        sources,
      };
      storeServerCache(cacheKey, response);
      return response;
    },
  };
}
