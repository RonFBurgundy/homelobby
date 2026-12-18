import { UserStatSchema, type AuthUser, type UserStat } from '@homelobby/shared';
import { isVisible, type FeatureGate } from '../features/visibility.js';
import type { UserStatLogger, UserStatProvider, UserStatProviderRegistry } from './types.js';

export const USER_STATS_PROVIDER_TIMEOUT_MS = 3_000;
export const USER_STATS_CACHE_TTL_MS = 5 * 60 * 1000;
/** A result missing a failed provider is cached briefly so an outage is not hammered. */
export const USER_STATS_PARTIAL_TTL_MS = 30 * 1000;
export const USER_STATS_CACHE_MAX_ENTRIES = 500;

export interface UserStatsService {
  /** The calling user's stats from every configured provider; failing providers are dropped. */
  getStatsForUser(user: AuthUser): Promise<UserStat[]>;
  clearCache(): void;
}

export interface CreateUserStatsServiceOptions {
  readonly registry: UserStatProviderRegistry;
  readonly logger: UserStatLogger;
  /** Switched-off providers are neither called nor shown; applied on every read, cache included. */
  readonly features?: FeatureGate;
  readonly timeoutMs?: number;
  readonly ttlMs?: number;
  readonly partialTtlMs?: number;
  readonly maxEntries?: number;
  readonly now?: () => number;
}

interface CachedPart {
  readonly featureIds: readonly string[] | undefined;
  readonly stats: UserStat[];
}

interface CacheEntry {
  readonly parts: CachedPart[];
  /** Configured providers left out because their features were off when this entry was built. */
  readonly skipped: ReadonlyArray<readonly string[] | undefined>;
  readonly expiresAt: number;
}

class ProviderTimeoutError extends Error {
  constructor(providerId: string, timeoutMs: number) {
    super(`Stat provider ${providerId} timed out after ${timeoutMs}ms`);
  }
}

function withTimeout<T>(providerId: string, timeoutMs: number, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ProviderTimeoutError(providerId, timeoutMs)), timeoutMs);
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

export function createUserStatsService(options: CreateUserStatsServiceOptions): UserStatsService {
  const { registry, logger, features } = options;
  const timeoutMs = options.timeoutMs ?? USER_STATS_PROVIDER_TIMEOUT_MS;
  const ttlMs = options.ttlMs ?? USER_STATS_CACHE_TTL_MS;
  const partialTtlMs = options.partialTtlMs ?? USER_STATS_PARTIAL_TTL_MS;
  const maxEntries = options.maxEntries ?? USER_STATS_CACHE_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  // Keyed by Home Lobby user id only: one user's entry can never answer another user's request.
  const cache = new Map<number, CacheEntry>();
  const inflight = new Map<number, Promise<CacheEntry>>();

  function store(userId: number, parts: CachedPart[], skipped: CacheEntry['skipped'], lifetimeMs: number): CacheEntry {
    if (!cache.has(userId) && cache.size >= maxEntries) {
      const t = now();
      for (const [key, entry] of cache) {
        if (entry.expiresAt <= t) cache.delete(key);
      }
      while (cache.size >= maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    }
    cache.delete(userId);
    const entry: CacheEntry = { parts, skipped, expiresAt: now() + lifetimeMs };
    cache.set(userId, entry);
    return entry;
  }

  async function runProvider(provider: UserStatProvider, user: AuthUser): Promise<UserStat[]> {
    const raw = await withTimeout(provider.id, timeoutMs, provider.getStats(user));
    const stats: UserStat[] = [];
    for (const item of raw) {
      const parsed = UserStatSchema.safeParse({
        ...item,
        id: `${provider.id}:${item.id}`,
        serviceSlug: provider.serviceSlug,
      });
      if (parsed.success) {
        stats.push(parsed.data);
      } else {
        logger.warn({ provider: provider.id, statId: item.id }, 'Dropped invalid footer stat');
      }
    }
    return stats;
  }

  async function compute(user: AuthUser): Promise<CacheEntry> {
    const skipped: Array<readonly string[] | undefined> = [];
    const providers = registry.list().filter((p) => {
      try {
        if (!p.isConfigured()) return false;
        if (!isVisible(features, p.featureIds, user)) {
          skipped.push(p.featureIds);
          return false;
        }
        return true;
      } catch (err) {
        logger.warn(
          { provider: p.id, err: err instanceof Error ? err.message : 'Unknown error' },
          'Stat provider configuration check failed',
        );
        return false;
      }
    });
    const results = await Promise.allSettled(providers.map((p) => runProvider(p, user)));
    const parts: CachedPart[] = [];
    let failed = false;
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        parts.push({ featureIds: providers[index]?.featureIds, stats: result.value });
        return;
      }
      failed = true;
      logger.warn(
        {
          provider: providers[index]?.id,
          err: result.reason instanceof Error ? result.reason.message : 'Unknown error',
        },
        'Stat provider failed for the Discover footer',
      );
    });
    return store(user.id, parts, skipped, failed ? partialTtlMs : ttlMs);
  }

  const visibleStats = (entry: CacheEntry, user: AuthUser): UserStat[] =>
    entry.parts.filter((p) => isVisible(features, p.featureIds, user)).flatMap((p) => p.stats);

  return {
    async getStatsForUser(user): Promise<UserStat[]> {
      const cached = cache.get(user.id);
      if (cached) {
        // A provider skipped while off may be on now: rebuild so it is not missing until the TTL ends.
        const stale =
          now() >= cached.expiresAt ||
          cached.skipped.some((ids) => isVisible(features, ids, user));
        if (!stale) return visibleStats(cached, user);
        cache.delete(user.id);
      }
      const pending = inflight.get(user.id);
      if (pending) return visibleStats(await pending, user);
      const run = compute(user).finally(() => inflight.delete(user.id));
      inflight.set(user.id, run);
      return visibleStats(await run, user);
    },
    clearCache(): void {
      cache.clear();
    },
  };
}
