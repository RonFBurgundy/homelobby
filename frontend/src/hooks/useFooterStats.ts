import { useEffect, useRef, useState } from 'react';
import type { UserStat } from '@homelobby/shared';
import { fetchFooterStats } from '../services';

/**
 * Loads the Discover footer stats once per mount and again whenever `reloadTick` changes
 * (the refresh button). Never throws: a failure hides the strip and is logged.
 */
export function useFooterStats(
  active: boolean,
  userId: number | null,
  reloadTick: number,
): readonly UserStat[] {
  const [stats, setStats] = useState<readonly UserStat[]>([]);
  const fetchedKey = useRef<string | null>(null);
  const latestRequest = useRef<number>(0);

  const mounted = useRef<boolean>(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!active) {
      return;
    }
    const key = `${String(userId)}:${String(reloadTick)}`;
    if (fetchedKey.current === key) {
      return;
    }
    fetchedKey.current = key;
    latestRequest.current += 1;
    const requestId = latestRequest.current;
    fetchFooterStats()
      .then((next) => {
        if (mounted.current && latestRequest.current === requestId) {
          setStats(next);
        }
      })
      .catch((err: unknown) => {
        console.warn('[discover-footer] stats unavailable; hiding stats strip', {
          message: err instanceof Error ? err.message : String(err),
        });
        if (mounted.current && latestRequest.current === requestId) {
          setStats([]);
        }
      });
  }, [active, userId, reloadTick]);

  return stats;
}
