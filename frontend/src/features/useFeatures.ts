import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFeatures } from '../services';
import { onFeatureDisabled } from '../services/featureGate';

export type FeaturesStatus = 'loading' | 'ready' | 'error';

export interface UseFeaturesResult {
  readonly available: ReadonlySet<string>;
  readonly status: FeaturesStatus;
  readonly retry: () => void;
  /** Reloads quietly: never goes back to `loading`, and keeps the current set if the reload fails. */
  readonly refresh: () => void;
}

export interface FeaturesState {
  readonly userId: number | null;
  readonly status: FeaturesStatus;
  readonly available: ReadonlySet<string>;
}

const EMPTY: ReadonlySet<string> = new Set<string>();

/** Fetches the feature list; any failure yields the error state with an empty set (fail closed). */
export async function loadFeatures(
  userId: number | null,
  fetcher: typeof fetchFeatures = fetchFeatures,
): Promise<FeaturesState> {
  try {
    const response = await fetcher();
    return {
      userId,
      status: 'ready',
      available: new Set(response.features.filter((item) => item.available).map((item) => item.id)),
    };
  } catch (err: unknown) {
    console.error('Failed to load available features', err);
    return { userId, status: 'error', available: EMPTY };
  }
}

/**
 * The state after a quiet reload: a good answer replaces the set, a failure keeps what we had
 * (the Settings page that triggered the reload must not unmount).
 */
export async function reloadFeatures(
  current: FeaturesState,
  fetcher: typeof fetchFeatures = fetchFeatures,
): Promise<FeaturesState> {
  const next = await loadFeatures(current.userId, fetcher);
  return next.status === 'ready' ? next : current;
}

/**
 * Which features the server has configured. Refetches when the user changes, ignores stale
 * responses, and fails closed (empty set) on error.
 */
export function useFeatures(enabled: boolean, userId: number | null): UseFeaturesResult {
  const [state, setState] = useState<FeaturesState>({
    userId,
    status: 'loading',
    available: EMPTY,
  });
  const [attempt, setAttempt] = useState<number>(0);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setState({ userId, status: 'loading', available: EMPTY });
    void loadFeatures(userId).then((next) => {
      if (!cancelled) {
        setState(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, userId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const stateRef = useRef<FeaturesState>(state);
  stateRef.current = state;
  const refreshSeq = useRef<number>(0);

  const refresh = useCallback((): void => {
    const seq = (refreshSeq.current += 1);
    const base = stateRef.current;
    void reloadFeatures(base).then((next) => {
      // A newer refresh, a user switch, or a full reload in between makes this answer stale.
      if (seq === refreshSeq.current && stateRef.current.userId === base.userId &&
        stateRef.current.status !== 'loading' &&
        next !== base) {
        setState(next);
      }
    });
  }, []);

  // A request refused as "feature turned off" means our list is stale.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    return onFeatureDisabled(refresh);
  }, [enabled, refresh]);

  // A state left over from another user must never be shown as this user's.
  if (state.userId !== userId) {
    return { available: EMPTY, status: 'loading', retry, refresh };
  }
  return { available: state.available, status: state.status, retry, refresh };
}
