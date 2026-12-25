import { useEffect, useState } from 'react';
import { listBrowseSources } from './registry';
import type { BrowseEntity } from './types';

/**
 * Fetches the entity list of every registered browse source in parallel. A failing
 * source is logged and contributes no row; the others are unaffected.
 */
export async function loadBrowseEntities(): Promise<
  Readonly<Record<string, ReadonlyArray<BrowseEntity>>>
> {
  const sources = listBrowseSources();
  const results = await Promise.allSettled(sources.map((source) => source.listEntities()));
  const next: Record<string, ReadonlyArray<BrowseEntity>> = {};
  results.forEach((result, index) => {
    const source = sources[index];
    if (!source) return;
    if (result.status === 'fulfilled') {
      next[source.id] = result.value;
    } else {
      console.warn(`Browse source "${source.id}" failed to list entities`, result.reason);
    }
  });
  return next;
}

/**
 * Loads the entity list of every registered source (for the Discover rows). A failing
 * source is logged and contributes no row; the others are unaffected.
 */
export function useBrowseEntities(
  active: boolean,
  userId: number | null,
  reloadTick: number,
): Readonly<Record<string, ReadonlyArray<BrowseEntity>>> {
  const [entities, setEntities] = useState<Readonly<Record<string, ReadonlyArray<BrowseEntity>>>>({});

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void loadBrowseEntities().then((next) => {
      if (!cancelled) setEntities(next);
    });
    return () => {
      cancelled = true;
    };
  }, [active, userId, reloadTick]);

  return entities;
}
