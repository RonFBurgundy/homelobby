import { UserStatSchema, type AuthUser, type UserStat } from '@homelobby/shared';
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
  readonly timeoutMs?: number;
  readonly ttlMs?: number;
  readonly partialTtlMs?: number;
  readonly maxEntries?: number;
  readonly now?: () => number;
}

interface CacheEntry {
  readonly stats: UserStat[];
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
  const { registry, logger } = options;
  const timeoutMs = options.timeoutMs ?? USER_STATS_PROVIDER_TIMEOUT_MS;
  const ttlMs = options.ttlMs ?? USER_STATS_CACHE_TTL_MS;
  const partialTtlMs = options.partialTtlMs ?? USER_STATS_PARTIAL_TTL_MS;
  const maxEntries = options.maxEntries ?? USER_STATS_CACHE_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  // Keyed by Home Lobby user id only: one user's entry can never answer another user's request.
  const cache = new Map<number, CacheEntry>();
  const inflight = new Map<number, Promise<UserStat[]>>();

  function store(userId: number, stats: UserStat[], lifetimeMs: number): void {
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
    cache.set(userId, { stats, expiresAt: now() + lifetimeMs });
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

  async function compute(user: AuthUser): Promise<UserStat[]> {
    const providers = registry.list().filter((p) => {
      try {
        return p.isConfigured();
      } catch (err) {
        logger.warn(
          { provider: p.id, err: err instanceof Error ? err.message : 'Unknown error' },
          'Stat provider configuration check failed',
        );
        return false;
      }
    });
    const results = await Promise.allSettled(providers.map((p) => runProvider(p, user)));
    const stats: UserStat[] = [];
    let failed = false;
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        stats.push(...result.value);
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
    store(user.id, stats, failed ? partialTtlMs : ttlMs);
    return stats;
  }

  return {
    async getStatsForUser(user): Promise<UserStat[]> {
      const cached = cache.get(user.id);
      if (cached) {
        if (now() < cached.expiresAt) return cached.stats;
        cache.delete(user.id);
      }
      const pending = inflight.get(user.id);
      if (pending) return pending;
      const run = compute(user).finally(() => inflight.delete(user.id));
      inflight.set(user.id, run);
      return run;
    },
    clearCache(): void {
      cache.clear();
    },
  };
}
