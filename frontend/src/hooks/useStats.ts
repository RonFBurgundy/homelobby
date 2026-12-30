import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserStatsResponse } from '@homelobby/shared';
import { fetchStatsFor, type StatsTarget } from '../services';

export interface UseStatsResult {
  readonly stats: UserStatsResponse | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
}

export interface UseStatsOptions {
  /** Stats kept from an earlier visit: shown at once, and not requested again until Refresh. */
  readonly initial?: UserStatsResponse;
  /** Called with the latest stats whenever they change. */
  readonly onData?: (stats: UserStatsResponse) => void;
  /** Optional admin target user; null (default) fetches the signed-in user's stats. */
  readonly target?: StatsTarget;
}

export function useStats(
  enabled: boolean,
  userId: number | null,
  options: UseStatsOptions = {},
): UseStatsResult {
  const { initial, onData, target = null } = options;
  const targetUserId = target?.userId ?? null;
  const initialForTarget = target === null ? initial : undefined;
  const [stats, setStats] = useState<UserStatsResponse | null>(initialForTarget ?? null);
  const [loading, setLoading] = useState<boolean>(
    initialForTarget === undefined && enabled && userId !== null,
  );
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(initialForTarget !== undefined);
  const lastUserRef = useRef<number | null>(userId);
  const lastTargetRef = useRef<number | null>(targetUserId);
  const refreshingRef = useRef(false);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // Kept data survives the first run; only a different user or target clears it.
    if (lastUserRef.current === userId && lastTargetRef.current === targetUserId) {
      return;
    }
    lastUserRef.current = userId;
    lastTargetRef.current = targetUserId;
    requestSeqRef.current += 1;
    hasLoadedRef.current = false;
    refreshingRef.current = false;
    setStats(null);
    setError(null);
    setLoading(false);
    setRefreshing(false);
  }, [userId, targetUserId]);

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

    void fetchStatsFor(target, false)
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
  }, [enabled, userId, targetUserId]);

  useEffect(() => {
    if (stats !== null) {
      onData?.(stats);
    }
  }, [stats, onData]);

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || userId === null || !mountedRef.current || refreshingRef.current) {
      return;
    }

    refreshingRef.current = true;
    setRefreshing(true);
    const seq = ++requestSeqRef.current;

    try {
      const nextStats = await fetchStatsFor(target, true);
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
  }, [enabled, userId, targetUserId]);

  return {
    stats,
    loading,
    refreshing,
    error,
    refresh,
  };
}
