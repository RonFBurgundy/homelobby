import type { TasteMap, TasteMapWindow } from '@homelobby/shared';
import { loadTasteMapUntilReady } from './tasteMapLoader';

/** A cached map older than this is shown at once and refreshed in the background. */
export const TASTE_MAP_STALE_MS = 5 * 60_000;

export type TasteMapFetcher = (window: TasteMapWindow) => Promise<TasteMap>;

export interface TasteMapCacheEntry {
  readonly map: TasteMap;
  readonly fetchedAt: number;
}

interface InFlight {
  readonly promise: Promise<TasteMap>;
  readonly listeners: Set<(map: TasteMap) => void>;
}

/**
 * Session store for taste maps, kept outside React so a map survives the Rows/Map toggle.
 * It belongs to one signed-in user: asking for another user's map first drops everything.
 */
export class TasteMapCache {
  private owner: number | null = null;
  private entries = new Map<TasteMapWindow, TasteMapCacheEntry>();
  private inFlight = new Map<TasteMapWindow, InFlight>();
  private generation = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Switches the store to this user, clearing it when the user changed (including sign-out). */
  setOwner(userId: number | null): void {
    if (this.owner === userId) return;
    this.owner = userId;
    this.clear();
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
    this.generation += 1;
  }

  peek(userId: number | null, window: TasteMapWindow): TasteMapCacheEntry | undefined {
    this.setOwner(userId);
    return this.entries.get(window);
  }

  isStale(entry: TasteMapCacheEntry): boolean {
    return this.now() - entry.fetchedAt > TASTE_MAP_STALE_MS;
  }

  /** Drops one window, or every window when none is given. */
  invalidate(userId: number | null, window?: TasteMapWindow): void {
    this.setOwner(userId);
    if (window) this.entries.delete(window);
    else this.entries.clear();
  }

  /**
   * Fetches a window's map until it is ready. Concurrent callers for the same window share one
   * request; `onBuilding` placeholders reach every caller. A ready map is stored for reuse.
   */
  load(
    userId: number | null,
    window: TasteMapWindow,
    fetchMap: TasteMapFetcher,
    onBuilding?: (map: TasteMap) => void,
  ): Promise<TasteMap> {
    this.setOwner(userId);
    const existing = this.inFlight.get(window);
    if (existing) {
      if (onBuilding) existing.listeners.add(onBuilding);
      return existing.promise;
    }
    const generation = this.generation;
    const listeners = new Set<(map: TasteMap) => void>();
    if (onBuilding) listeners.add(onBuilding);
    const promise = loadTasteMapUntilReady({
      fetchMap,
      window,
      isCancelled: () => generation !== this.generation,
      onBuilding: (map) => {
        for (const listener of listeners) listener(map);
      },
    }).then((map) => {
      if (!map) throw new Error('Taste map load was cancelled');
      if (generation === this.generation) this.entries.set(window, { map, fetchedAt: this.now() });
      return map;
    });
    const record: InFlight = { promise, listeners };
    this.inFlight.set(window, record);
    const release = (): void => {
      if (this.inFlight.get(window) === record) this.inFlight.delete(window);
    };
    promise.then(release, release);
    return promise;
  }

  /** Warms a window without surfacing errors to the UI. */
  prefetch(userId: number | null, window: TasteMapWindow, fetchMap: TasteMapFetcher): void {
    if (this.peek(userId, window) || this.inFlight.has(window)) return;
    this.load(userId, window, fetchMap).catch((err: unknown) => {
      console.warn('Could not prefetch the taste map', { window, err: err instanceof Error ? err.message : 'Unknown error' });
    });
  }
}

export const tasteMapCache = new TasteMapCache();

/** Runs `task` when the browser is idle; falls back to a short timer where idle callbacks do not exist. */
export function runWhenIdle(task: () => void): () => void {
  const g = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof g.requestIdleCallback === 'function') {
    const id = g.requestIdleCallback(task, { timeout: 2000 });
    return () => g.cancelIdleCallback?.(id);
  }
  const id = globalThis.setTimeout(task, 200);
  return () => globalThis.clearTimeout(id);
}
