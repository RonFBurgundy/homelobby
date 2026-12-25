export interface SwrCacheLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface CreateSwrCacheOptions {
  readonly freshMs: number;
  readonly staleMs: number;
  readonly maxEntries: number;
  readonly now?: () => number;
  readonly logger?: SwrCacheLogger;
  readonly name?: string;
}

export interface SwrCacheGetOptions {
  /** Skip cached values and force a fresh upstream load (e.g. `Cache-Control: no-cache`). */
  readonly bypass?: boolean;
}

export interface SwrCache<T> {
  get(key: string, load: () => Promise<T>, options?: SwrCacheGetOptions): Promise<T>;
  invalidate(prefix?: string): void;
  size(): number;
}

interface CacheEntry<T> {
  readonly value: T;
  readonly freshUntil: number;
  readonly staleUntil: number;
}

interface LoadToken {
  readonly key: string;
  cancelled: boolean;
}

const NO_CACHE_DIRECTIVE = /(?:^|,)\s*no-cache(?:\s*=|\s*,|\s*$)/i;

/** Returns true when the incoming HTTP `Cache-Control` header asks to bypass cached responses. */
export function isNoCacheRequest(header: string | readonly string[] | undefined): boolean {
  if (typeof header === 'string') {
    return NO_CACHE_DIRECTIVE.test(header);
  }
  if (Array.isArray(header)) {
    return header.some((part) => NO_CACHE_DIRECTIVE.test(part));
  }
  return false;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Stale-while-revalidate in-memory cache with single-flight coalescing and LRU eviction.
 *
 * - Fresh hit (`age < freshMs`): returns cached value immediately.
 * - Stale hit (`freshMs <= age < staleMs`): returns cached value immediately and refreshes once
 *   in the background; refresh failures are logged with the key and the stale value is kept until
 *   `staleMs` elapses.
 * - Miss or expired (`age >= staleMs`): awaits `load()` (concurrent misses share one promise);
 *   errors propagate and are never cached.
 */
export function createSwrCache<T>(options: CreateSwrCacheOptions): SwrCache<T> {
  const freshMs = Math.max(0, options.freshMs);
  const staleMs = Math.max(freshMs, options.staleMs);
  const maxEntries = Math.max(0, Math.floor(options.maxEntries));
  const now = options.now ?? Date.now;
  const { logger, name } = options;

  const cache = new Map<string, CacheEntry<T>>();
  const inflight = new Map<string, Promise<T>>();
  const bgInflight = new Map<string, Promise<void>>();
  const activeLoads = new Set<LoadToken>();

  function touch(key: string, entry: CacheEntry<T>): void {
    cache.delete(key);
    cache.set(key, entry);
  }

  function store(key: string, value: T): void {
    if (maxEntries <= 0) {
      return;
    }
    const timestamp = now();
    if (!cache.has(key) && cache.size >= maxEntries) {
      for (const [entryKey, entry] of cache) {
        if (timestamp >= entry.staleUntil) {
          cache.delete(entryKey);
        }
      }
      while (cache.size >= maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        cache.delete(oldest);
      }
    }
    cache.delete(key);
    cache.set(key, {
      value,
      freshUntil: timestamp + freshMs,
      staleUntil: timestamp + staleMs,
    });
  }

  function invokeLoad(load: () => Promise<T>): Promise<T> {
    try {
      return Promise.resolve(load());
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function startBackgroundRefresh(key: string, load: () => Promise<T>): void {
    if (bgInflight.has(key) || inflight.has(key)) {
      return;
    }
    const token: LoadToken = { key, cancelled: false };
    activeLoads.add(token);

    const refreshPromise = invokeLoad(load)
      .then(
        (value) => {
          if (!token.cancelled) {
            store(key, value);
          }
        },
        (err: unknown) => {
          logger?.warn(
            {
              ...(name !== undefined ? { cache: name } : {}),
              key,
              err: errorMessage(err),
            },
            'SWR cache background refresh failed',
          );
        },
      )
      .finally(() => {
        activeLoads.delete(token);
        if (bgInflight.get(key) === refreshPromise) {
          bgInflight.delete(key);
        }
      });

    bgInflight.set(key, refreshPromise);
  }

  function startForegroundLoad(key: string, load: () => Promise<T>): Promise<T> {
    const token: LoadToken = { key, cancelled: false };
    activeLoads.add(token);

    const promise = invokeLoad(load)
      .then((value) => {
        if (!token.cancelled) {
          store(key, value);
        }
        return value;
      })
      .finally(() => {
        activeLoads.delete(token);
        if (inflight.get(key) === promise) {
          inflight.delete(key);
        }
      });

    inflight.set(key, promise);
    return promise;
  }

  return {
    get(key: string, load: () => Promise<T>, getOptions?: SwrCacheGetOptions): Promise<T> {
      if (getOptions?.bypass) {
        // Cancel any older in-flight load for this key so it cannot overwrite the forced refresh.
        for (const token of activeLoads) {
          if (token.key === key) {
            token.cancelled = true;
          }
        }
        inflight.delete(key);
        bgInflight.delete(key);
        return startForegroundLoad(key, load);
      }

      const entry = cache.get(key);
      if (entry !== undefined) {
        const timestamp = now();
        if (timestamp < entry.freshUntil) {
          touch(key, entry);
          return Promise.resolve(entry.value);
        }
        if (timestamp < entry.staleUntil) {
          touch(key, entry);
          startBackgroundRefresh(key, load);
          return Promise.resolve(entry.value);
        }
        cache.delete(key);
      }

      const pending = inflight.get(key);
      if (pending !== undefined) {
        return pending;
      }

      return startForegroundLoad(key, load);
    },

    invalidate(prefix?: string): void {
      if (prefix === undefined || prefix === '') {
        cache.clear();
        inflight.clear();
        bgInflight.clear();
        for (const token of activeLoads) {
          token.cancelled = true;
        }
        return;
      }

      for (const key of cache.keys()) {
        if (key.startsWith(prefix)) {
          cache.delete(key);
        }
      }
      for (const key of inflight.keys()) {
        if (key.startsWith(prefix)) {
          inflight.delete(key);
        }
      }
      for (const key of bgInflight.keys()) {
        if (key.startsWith(prefix)) {
          bgInflight.delete(key);
        }
      }
      for (const token of activeLoads) {
        if (token.key.startsWith(prefix)) {
          token.cancelled = true;
        }
      }
    },

    size(): number {
      return cache.size;
    },
  };
}
