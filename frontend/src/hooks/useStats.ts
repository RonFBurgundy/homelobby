import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserStatsResponse } from '@homelobby/shared';
import { fetchMyStats } from '../services';

export interface UseStatsResult {
  readonly stats: UserStatsResponse | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
}

export function useStats(enabled: boolean, userId: number | null): UseStatsResult {
  const [stats, setStats] = useState<UserStatsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled && userId !== null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);
  const refreshingRef = useRef(false);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    requestSeqRef.current += 1;
    hasLoadedRef.current = false;
    refreshingRef.current = false;
    setStats(null);
    setError(null);
    setLoading(false);
    setRefreshing(false);
  }, [userId]);

  useEffect(() => {
    if (!enabled || userId === null) {
      setLoading(false);
      return;
    }

    if (hasLoadedRef.current) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const seq = ++requestSeqRef.current;

    void fetchMyStats(false)
      .then((nextStats) => {
        if (cancelled || !mountedRef.current || seq !== requestSeqRef.current) {
          return;
        }
        hasLoadedRef.current = true;
        setStats(nextStats);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled || !mountedRef.current || seq !== requestSeqRef.current) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load listening & watch stats.');
      })
      .finally(() => {
        if (!cancelled && mountedRef.current && seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, userId]);

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || userId === null || !mountedRef.current || refreshingRef.current) {
      return;
    }

    refreshingRef.current = true;
    setRefreshing(true);
    const seq = ++requestSeqRef.current;

    try {
      const nextStats = await fetchMyStats(true);
      if (mountedRef.current && seq === requestSeqRef.current) {
        hasLoadedRef.current = true;
        setStats(nextStats);
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to refresh listening & watch stats.');
      }
    } finally {
      refreshingRef.current = false;
      if (mountedRef.current && seq === requestSeqRef.current) {
        setRefreshing(false);
      }
    }
  }, [enabled, userId]);

  return {
    stats,
    loading,
    refreshing,
    error,
    refresh,
  };
}
