import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ServiceStatusEntry, StatusOverviewResponse } from '@homelobby/shared';
import { fetchStatusOverview, postAdminStatusRefresh } from '../services';

export interface UseStatusResult {
  readonly overview: StatusOverviewResponse | null;
  readonly statusByServiceId: ReadonlyMap<number, ServiceStatusEntry>;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly refreshNow: () => Promise<void>;
}

const POLL_INTERVAL_MS = 30_000;

export function useStatus(
  enabled: boolean,
  isAdmin: boolean,
  csrfToken: string | null,
  userId: number | null,
): UseStatusResult {
  const [overview, setOverview] = useState<StatusOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled && userId !== null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const pollInFlightRef = useRef(false);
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
    pollInFlightRef.current = false;
    refreshingRef.current = false;
    setOverview(null);
    setError(null);
    setLoading(false);
    setRefreshing(false);
  }, [userId]);

  useEffect(() => {
    if (!enabled || userId === null) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const runFetch = async (isInitial: boolean): Promise<void> => {
      if (!isInitial && (pollInFlightRef.current || refreshingRef.current)) {
        return;
      }
      pollInFlightRef.current = true;
      const seq = ++requestSeqRef.current;

      try {
        const nextOverview = await fetchStatusOverview();
        if (cancelled || !mountedRef.current || seq !== requestSeqRef.current) {
          return;
        }
        setOverview(nextOverview);
        setError(null);
      } catch (err: unknown) {
        if (cancelled || !mountedRef.current || seq !== requestSeqRef.current) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load service status.');
      } finally {
        if (seq === requestSeqRef.current) {
          pollInFlightRef.current = false;
        }
        if (isInitial && !cancelled && mountedRef.current && seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    };

    void runFetch(true);

    const timer = setInterval(() => {
      void runFetch(false);
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, userId]);

  const refreshNow = useCallback(async () => {
    if (!enabled || userId === null || !mountedRef.current || refreshingRef.current) {
      return;
    }

    refreshingRef.current = true;
    setRefreshing(true);
    const seq = ++requestSeqRef.current;

    try {
      const nextOverview =
        isAdmin && csrfToken
          ? await postAdminStatusRefresh(csrfToken)
          : await fetchStatusOverview();

      if (mountedRef.current && seq === requestSeqRef.current) {
        setOverview(nextOverview);
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to refresh service status.');
      }
    } finally {
      refreshingRef.current = false;
      if (mountedRef.current && seq === requestSeqRef.current) {
        setRefreshing(false);
      }
    }
  }, [csrfToken, enabled, isAdmin, userId]);

  const statusByServiceId = useMemo<ReadonlyMap<number, ServiceStatusEntry>>(() => {
    const map = new Map<number, ServiceStatusEntry>();
    if (overview) {
      for (const entry of overview.services) {
        map.set(entry.serviceId, entry);
      }
    }
    return map;
  }, [overview]);

  return {
    overview,
    statusByServiceId,
    loading,
    refreshing,
    error,
    refreshNow,
  };
}
