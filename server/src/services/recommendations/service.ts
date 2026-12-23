import type { AuthUser, RecommendationItem, RecommendationsResponse } from '@homelobby/shared';
import { isVisible, type FeatureGate } from '../features/visibility.js';
import type {
  CandidateSource,
  CandidateSourceRegistry,
  RecommendationCandidate,
  RecommendationLogger,
  TasteSource,
  TasteSourceRegistry,
  WatchedTitle,
} from './types.js';

export const RECOMMENDATION_SEED_COUNT = 5;
export const RECOMMENDATION_LIMIT = 20;
/** How many recent titles are read: the first few seed, all of them count as already watched. */
export const RECOMMENDATION_WATCHED_WINDOW = 60;
export const RECOMMENDATION_CONCURRENCY = 3;
export const RECOMMENDATION_CACHE_TTL_MS = 15 * 60 * 1000;
/** A result built while a source failed is cached briefly so an outage is not hammered. */
export const RECOMMENDATION_PARTIAL_TTL_MS = 30 * 1000;
export const RECOMMENDATION_CACHE_MAX_ENTRIES = 500;

export interface RecommendationsService {
  /** The calling user's recommendations; failing sources are dropped and logged, never thrown. */
  getForUser(user: AuthUser): Promise<RecommendationsResponse>;
  clearCache(): void;
}

export interface CreateRecommendationsServiceOptions {
  readonly tasteSources: TasteSourceRegistry;
  readonly candidateSources: CandidateSourceRegistry;
  readonly logger: RecommendationLogger;
  readonly features?: FeatureGate;
  readonly seeds?: number;
  readonly limit?: number;
  readonly concurrency?: number;
  readonly ttlMs?: number;
  readonly partialTtlMs?: number;
  readonly maxEntries?: number;
  readonly now?: () => number;
}

interface CacheEntry {
  readonly value: RecommendationsResponse;
  readonly expiresAt: number;
}

interface Tally {
  readonly item: RecommendationCandidate['item'];
  popularity: number;
  readonly seedKeys: Set<string>;
  /** The most recently watched seed that suggested it. */
  readonly because: string;
}

const refKey = (ref: { readonly mediaType: string; readonly tmdbId: number }): string =>
  `${ref.mediaType}:${ref.tmdbId}`;

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : 'Unknown error');

/** Runs at most `limit` tasks at once, preserving result order. */
async function runBounded<T>(limit: number, tasks: ReadonlyArray<() => Promise<T>>): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < tasks.length) {
      const index = cursor;
      cursor += 1;
      const task = tasks[index];
      if (task) results[index] = await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return results;
}

export function createRecommendationsService(
  options: CreateRecommendationsServiceOptions,
): RecommendationsService {
  const { tasteSources, candidateSources, logger, features } = options;
  const seedCount = options.seeds ?? RECOMMENDATION_SEED_COUNT;
  const limit = options.limit ?? RECOMMENDATION_LIMIT;
  const concurrency = options.concurrency ?? RECOMMENDATION_CONCURRENCY;
  const ttlMs = options.ttlMs ?? RECOMMENDATION_CACHE_TTL_MS;
  const partialTtlMs = options.partialTtlMs ?? RECOMMENDATION_PARTIAL_TTL_MS;
  const maxEntries = options.maxEntries ?? RECOMMENDATION_CACHE_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  // Keyed by Home Lobby user id only: one user's entry can never answer another user's request.
  const cache = new Map<number, CacheEntry>();
  const inflight = new Map<number, Promise<RecommendationsResponse>>();

  function store(userId: number, value: RecommendationsResponse, lifetimeMs: number): void {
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
    cache.set(userId, { value, expiresAt: now() + lifetimeMs });
  }

  function usable<T extends TasteSource | CandidateSource>(sources: readonly T[], user: AuthUser): T[] {
    return sources.filter((source) => {
      try {
        return source.isConfigured() && isVisible(features, source.featureIds, user);
      } catch (err) {
        logger.warn({ source: source.id, err: errMessage(err) }, 'Recommendation source configuration check failed');
        return false;
      }
    });
  }

  async function compute(user: AuthUser): Promise<{ value: RecommendationsResponse; failed: boolean }> {
    const taste = usable(tasteSources.list(), user);
    const candidates = usable(candidateSources.list(), user);
    if (taste.length === 0 || candidates.length === 0) {
      return { value: { configured: false, items: [], seeds: [] }, failed: false };
    }

    let failed = false;
    const watchedByKey = new Map<string, WatchedTitle>();
    const tasteResults = await Promise.allSettled(
      taste.map((source) => source.recentTitles(user, RECOMMENDATION_WATCHED_WINDOW)),
    );
    tasteResults.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        for (const title of result.value) {
          const key = refKey(title);
          const existing = watchedByKey.get(key);
          if (!existing || Date.parse(title.watchedAt) > Date.parse(existing.watchedAt)) {
            watchedByKey.set(key, title);
          }
        }
        return;
      }
      failed = true;
      logger.warn(
        { source: taste[index]?.id, err: errMessage(result.reason) },
        'Recommendation taste source failed',
      );
    });

    const watched = [...watchedByKey.values()].sort(
      (a, b) => Date.parse(b.watchedAt) - Date.parse(a.watchedAt) || a.tmdbId - b.tmdbId,
    );
    const seeds = watched.slice(0, seedCount);
    if (seeds.length === 0) {
      return { value: { configured: true, items: [], seeds: [] }, failed };
    }

    const tasks = seeds.flatMap((seed) =>
      candidates.map((source) => async (): Promise<{ seed: WatchedTitle; found: RecommendationCandidate[] }> => {
        try {
          return { seed, found: await source.candidatesFor(user, seed) };
        } catch (err) {
          failed = true;
          logger.warn(
            { source: source.id, seedTmdbId: seed.tmdbId, err: errMessage(err) },
            'Recommendation candidate source failed',
          );
          return { seed, found: [] };
        }
      }),
    );
    const settled = await runBounded(concurrency, tasks);

    const tallies = new Map<string, Tally>();
    for (const { seed, found } of settled) {
      for (const candidate of found) {
        const key = refKey({ mediaType: candidate.item.mediaType, tmdbId: candidate.item.id });
        // Already watched (which also covers every seed), requested, or in the library.
        if (watchedByKey.has(key) || candidate.item.status !== 'unknown') continue;
        const tally = tallies.get(key);
        if (tally) {
          tally.seedKeys.add(refKey(seed));
          tally.popularity = Math.max(tally.popularity, candidate.popularity);
        } else {
          tallies.set(key, {
            item: candidate.item,
            popularity: candidate.popularity,
            seedKeys: new Set([refKey(seed)]),
            because: seed.title,
          });
        }
      }
    }

    // `settled` is seed-major (most recent seed first), so `because` is the newest seed that suggested it.
    const items: RecommendationItem[] = [...tallies.values()]
      .sort(
        (a, b) =>
          b.seedKeys.size - a.seedKeys.size ||
          b.popularity - a.popularity ||
          a.item.id - b.item.id,
      )
      .slice(0, limit)
      .map((tally) => ({ ...tally.item, becauseOf: { title: tally.because } }));

    return {
      value: { configured: true, items, seeds: seeds.map((seed) => ({ title: seed.title })) },
      failed,
    };
  }

  return {
    async getForUser(user: AuthUser): Promise<RecommendationsResponse> {
      const cached = cache.get(user.id);
      if (cached) {
        if (cached.expiresAt > now()) return cached.value;
        cache.delete(user.id);
      }
      const pending = inflight.get(user.id);
      if (pending) return pending;
      const run = compute(user)
        .then(({ value, failed }) => {
          store(user.id, value, failed ? partialTtlMs : ttlMs);
          return value;
        })
        .finally(() => {
          inflight.delete(user.id);
        });
      inflight.set(user.id, run);
      return run;
    },
    clearCache(): void {
      cache.clear();
    },
  };
}
