import type {
  AuthUser,
  PeopleSearchResponse,
  PeopleSearchSourceStatus,
  PersonHit,
  PersonPage,
} from '@homelobby/shared';
import { filterVisible, isVisible, type FeatureGate } from '../features/visibility.js';
import type { PeopleLogger, PersonSource, PersonSourceRegistry } from './types.js';

export const PEOPLE_SOURCE_TIMEOUT_MS = 6_000;
export const PEOPLE_CACHE_TTL_MS = 300_000;
export const PEOPLE_CACHE_MAX_ENTRIES = 200;
export const PEOPLE_SEARCH_MAX_HITS = 24;

export interface CreatePeopleServiceOptions {
  readonly registry: PersonSourceRegistry;
  readonly log: PeopleLogger;
  readonly features?: FeatureGate;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly now?: () => number;
}

export interface PeopleService {
  search(viewer: AuthUser, query: string): Promise<PeopleSearchResponse>;
  getPerson(viewer: AuthUser, sourceId: string, id: string): Promise<PersonPage | null>;
}

interface PersonCacheEntry {
  readonly value: PersonPage;
  readonly expiresAt: number;
}

class PersonSourceTimeoutError extends Error {
  constructor(sourceId: string, timeoutMs: number) {
    super(`Person source ${sourceId} timed out after ${timeoutMs}ms`);
  }
}

function runWithAbortTimeout<T>(
  sourceId: string,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort();
      reject(new PersonSourceTimeoutError(sourceId, timeoutMs));
    }, timeoutMs);

    Promise.resolve()
      .then(() => fn(controller.signal))
      .then(
        (value) => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;
          resolve(value);
        },
        (err: unknown) => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;
          reject(err instanceof Error ? err : new Error('Unknown error'));
        },
      );
  });
}

function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function createPeopleService(options: CreatePeopleServiceOptions): PeopleService {
  const { registry, log, features } = options;
  const timeoutMs = options.timeoutMs ?? PEOPLE_SOURCE_TIMEOUT_MS;
  const cacheTtlMs = options.cacheTtlMs ?? PEOPLE_CACHE_TTL_MS;
  const now = options.now ?? Date.now;

  const pageCache = new Map<string, PersonCacheEntry>();

  function selectConfiguredVisibleSources(viewer: AuthUser): PersonSource[] {
    const visible = filterVisible(features, registry.list(), viewer);
    return visible.filter((source) => source.isConfigured());
  }

  function storePageCache(key: string, value: PersonPage): void {
    if (!pageCache.has(key) && pageCache.size >= PEOPLE_CACHE_MAX_ENTRIES) {
      const oldest = pageCache.keys().next().value;
      if (oldest !== undefined) pageCache.delete(oldest);
    }
    pageCache.delete(key);
    pageCache.set(key, { value, expiresAt: now() + cacheTtlMs });
  }

  return {
    async search(viewer, query): Promise<PeopleSearchResponse> {
      const activeSources = selectConfiguredVisibleSources(viewer);
      const settled = await Promise.allSettled(
        activeSources.map((source) =>
          runWithAbortTimeout(source.id, timeoutMs, (signal) =>
            source.search(viewer, query, signal),
          ),
        ),
      );

      const exactMatches: PersonHit[] = [];
      const otherMatches: PersonHit[] = [];
      const sources: PeopleSearchSourceStatus[] = [];
      const normalizedQuery = normalizeName(query);

      settled.forEach((result, index) => {
        const source = activeSources[index];
        if (source === undefined) return;
        if (result.status === 'rejected') {
          const message = result.reason instanceof Error ? result.reason.message : 'Unknown error';
          log.warn({ sourceId: source.id, err: message }, 'Person source failed');
          sources.push({ id: source.id, ok: false });
          return;
        }

        sources.push({ id: source.id, ok: true });
        const seenIds = new Set<string>();
        for (const rawHit of result.value) {
          if (seenIds.has(rawHit.id)) continue;
          seenIds.add(rawHit.id);
          const hit: PersonHit = { ...rawHit, sourceId: source.id };
          if (normalizeName(hit.name) === normalizedQuery) {
            exactMatches.push(hit);
          } else {
            otherMatches.push(hit);
          }
        }
      });

      return {
        people: [...exactMatches, ...otherMatches].slice(0, PEOPLE_SEARCH_MAX_HITS),
        sources,
      };
    },

    async getPerson(viewer, sourceId, id): Promise<PersonPage | null> {
      const source = registry.get(sourceId);
      if (!source || !source.isConfigured() || !isVisible(features, source.featureIds, viewer)) {
        return null;
      }

      const cacheKey = `${sourceId}:${id}:${viewer.id}`;
      const cached = pageCache.get(cacheKey);
      if (cached !== undefined) {
        if (now() < cached.expiresAt) return cached.value;
        pageCache.delete(cacheKey);
      }

      const page = await runWithAbortTimeout(source.id, timeoutMs, (signal) =>
        source.getPerson(viewer, id, signal),
      );
      if (page === null) return null;

      const stamped: PersonPage = { ...page, sourceId: source.id };
      storePageCache(cacheKey, stamped);
      return stamped;
    },
  };
}
