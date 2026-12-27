import { useEffect, useState } from 'react';
import type { TasteMapTimeline, TasteMapWindow } from '@homelobby/shared';
import { fetchTasteMapTimeline } from '../services/musicTasteApi';

/** Delay between polls while the server is still building the All time timeline. */
export const TIMELINE_POLL_MS = 10_000;

export interface UseTasteMapTimelineReturn {
  readonly timeline: TasteMapTimeline | null;
  readonly loading: boolean;
}

/**
 * Loads the monthly rolling-year timeline while the taste map is on the `'all'` window.
 * Polls every 10 s while `status === 'building'` and stops immediately when the window
 * changes away from `'all'` or on unmount.
 */
export function useTasteMapTimeline(
  window: TasteMapWindow,
  fetchTimeline: () => Promise<TasteMapTimeline> = fetchTasteMapTimeline,
): UseTasteMapTimelineReturn {
  const [timeline, setTimeline] = useState<TasteMapTimeline | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    if (window !== 'all') {
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;

    const load = (): void => {
      setLoading(true);
      fetchTimeline()
        .then((next) => {
          if (cancelled) return;
          setTimeline(next);
          if (next.status === 'building') {
            timerId = globalThis.setTimeout(() => {
              timerId = null;
              if (!cancelled) load();
            }, TIMELINE_POLL_MS);
          } else {
            setLoading(false);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          console.warn('Could not load the taste map timeline', {
            err: err instanceof Error ? err.message : 'Unknown error',
          });
          setLoading(false);
        });
    };

    load();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
        timerId = null;
      }
    };
  }, [window, fetchTimeline]);

  return { timeline, loading };
}
