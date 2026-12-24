import { useEffect, useState } from 'react';
import type { MusicTasteSourceInfo } from '@homelobby/shared';
import { fetchTasteSources } from '../services/musicTasteApi';

export interface UseTasteSourcesResult {
  readonly sources: readonly MusicTasteSourceInfo[];
  /** True once the lookup finished, whether or not it found a source. */
  readonly ready: boolean;
  /** Id of the first source; null while loading or when the taste features are unavailable. */
  readonly sourceId: string | null;
}

/** Which taste sources the signed-in user can use. An empty list hides every taste feature. */
export function useTasteSources(enabled: boolean = true): UseTasteSourcesResult {
  const [sources, setSources] = useState<readonly MusicTasteSourceInfo[]>([]);
  const [ready, setReady] = useState<boolean>(false);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    fetchTasteSources()
      .then((res) => {
        if (cancelled) return;
        setSources(res.sources);
        setReady(true);
      })
      .catch((err: unknown) => {
        console.warn('Could not load taste sources', err instanceof Error ? err.message : err);
        if (cancelled) return;
        setSources([]);
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { sources, ready, sourceId: sources[0]?.id ?? null };
}
