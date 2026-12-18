import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  DEFAULT_USER_PREFERENCES,
  type UiDensity,
  type UpdateUserPreferencesRequest,
  type UserPreferences,
} from '@homelobby/shared';
import { fetchUserPreferences, updateUserPreferences } from '../services';

export interface UsePreferencesResult {
  readonly preferences: UserPreferences;
  readonly loading: boolean;
  readonly error: string | null;
  readonly setDensity: (density: UiDensity) => void;
  readonly hideService: (slug: string) => void;
  readonly unhideService: (slug: string) => void;
}

function describe(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function usePreferences(csrfToken: string | null, userId: number | null): UsePreferencesResult {
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);
  const [loading, setLoading] = useState<boolean>(userId !== null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<UserPreferences>(DEFAULT_USER_PREFERENCES);

  const apply = useCallback((next: UserPreferences): void => {
    latest.current = next;
    setPreferences(next);
  }, []);

  useEffect(() => {
    if (userId === null) {
      apply(DEFAULT_USER_PREFERENCES);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchUserPreferences()
      .then((loaded) => {
        if (!cancelled) apply(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describe(err, 'Failed to load preferences'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, apply]);

  const mutate = useCallback(
    (patch: UpdateUserPreferencesRequest): void => {
      const previous = latest.current;
      if (!csrfToken) {
        setError('Cannot save preferences: missing session token');
        return;
      }
      apply({ ...previous, ...patch });
      setError(null);
      updateUserPreferences(patch, csrfToken)
        .then((saved) => apply(saved))
        .catch((err: unknown) => {
          apply(previous);
          setError(describe(err, 'Failed to save preferences'));
        });
    },
    [csrfToken, apply],
  );

  const setDensity = useCallback((density: UiDensity): void => mutate({ density }), [mutate]);

  const hideService = useCallback(
    (slug: string): void => {
      const current = latest.current.hiddenServices;
      if (current.includes(slug)) return;
      mutate({ hiddenServices: [...current, slug] });
    },
    [mutate],
  );

  const unhideService = useCallback(
    (slug: string): void => {
      const current = latest.current.hiddenServices;
      if (!current.includes(slug)) return;
      mutate({ hiddenServices: current.filter((s) => s !== slug) });
    },
    [mutate],
  );

  return { preferences, loading, error, setDensity, hideService, unhideService };
}

const noop = (): void => undefined;

const DEFAULT_CONTEXT: UsePreferencesResult = {
  preferences: DEFAULT_USER_PREFERENCES,
  loading: false,
  error: null,
  setDensity: noop,
  hideService: noop,
  unhideService: noop,
};

const PreferencesContext = createContext<UsePreferencesResult>(DEFAULT_CONTEXT);

export interface PreferencesProviderProps {
  readonly value: UsePreferencesResult;
  readonly children: ReactNode;
}

export function PreferencesProvider({ value, children }: PreferencesProviderProps): JSX.Element {
  return createElement(PreferencesContext.Provider, { value }, children);
}

export function usePreferencesContext(): UsePreferencesResult {
  return useContext(PreferencesContext);
}
