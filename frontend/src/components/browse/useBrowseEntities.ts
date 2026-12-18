import { useEffect, useState } from 'react';
import { listBrowseSources } from './registry';
import type { BrowseEntity } from './types';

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
    const sources = listBrowseSources();
    void Promise.allSettled(sources.map((source) => source.listEntities())).then((results) => {
      if (cancelled) return;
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
      setEntities(next);
    });
    return () => {
      cancelled = true;
    };
  }, [active, userId, reloadTick]);

  return entities;
}
