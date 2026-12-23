import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthProviderSummary, AuthUser } from '@homelobby/shared';
import {
  ApiError,
  completeAuth,
  fetchAuthMe,
  fetchAuthProviders,
  postLogout,
  postLogoutAll,
  signInWithCredentials as postCredentials,
  startAuth,
} from '../services';
import { describeAuthError, takeAuthErrorParam } from './authError';

export type AuthStatus = 'loading' | 'unauthenticated' | 'signing_in' | 'authenticated';

export interface AuthState {
  readonly status: AuthStatus;
  readonly user: AuthUser | null;
  readonly csrfToken: string | null;
  readonly error: string | null;
  readonly authUrl: string | null;
  readonly providers: readonly AuthProviderSummary[];
  readonly providersLoading: boolean;
  readonly signInWith: (providerId: string) => Promise<void>;
  readonly signInWithCredentials: (
    providerId: string,
    username: string,
    password: string,
  ) => Promise<void>;
  readonly signInWithPlex: () => Promise<void>;
  readonly cancelSignIn: () => void;
  readonly signOut: () => Promise<void>;
  readonly signOutAll: () => Promise<void>;
}

const POLL_INTERVAL_MS = 2000;
const REDIRECT_RESUME_POLL_ATTEMPTS = 30;
const PENDING_AUTH_STORAGE_KEY = 'homelobby:authPending';
const LEGACY_PLEX_PIN_STORAGE_KEY = 'homelobby:plexPin';
const PENDING_AUTH_MAX_AGE_MS = 10 * 60 * 1000;
const PLEX_POPUP_COMPLETE_PARAM = 'plex_auth_complete';
const FALLBACK_PROVIDERS: readonly AuthProviderSummary[] = [
  { id: 'plex', label: 'Plex', kind: 'redirect' },
];

interface PendingAuth {
  readonly provider: string;
  readonly clientRef: string;
}

function storePendingAuth(provider: string, clientRef: string): void {
  try {
    window.sessionStorage.setItem(
      PENDING_AUTH_STORAGE_KEY,
      JSON.stringify({ provider, clientRef, at: Date.now() }),
    );
  } catch {
    // Storage unavailable (private mode); redirect sign-in cannot resume.
  }
}

function clearPendingAuth(): void {
  try {
    window.sessionStorage.removeItem(PENDING_AUTH_STORAGE_KEY);
    // Entries from the Plex-only flow cannot be completed on the generic route; drop them.
    window.sessionStorage.removeItem(LEGACY_PLEX_PIN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function readPendingAuth(): PendingAuth | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_AUTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) {
      const { provider, clientRef, at } = parsed as {
        provider?: unknown;
        clientRef?: unknown;
        at?: unknown;
      };
      if (
        typeof provider === 'string' &&
        typeof clientRef === 'string' &&
        typeof at === 'number' &&
        Date.now() - at < PENDING_AUTH_MAX_AGE_MS
      ) {
        return { provider, clientRef };
      }
    }
    clearPendingAuth();
    return null;
  } catch (err: unknown) {
    console.warn(
      '[auth] discarding unreadable pending sign-in',
      err instanceof Error ? { message: err.message } : { err },
    );
    clearPendingAuth();
    return null;
  }
}

function buildForwardUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

function stripLegacyPopupParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(PLEX_POPUP_COMPLETE_PARAM)) {
      return;
    }
    url.searchParams.delete(PLEX_POPUP_COMPLETE_PARAM);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } catch (err: unknown) {
    console.warn(
      '[auth] failed to strip legacy popup param',
      err instanceof Error ? { message: err.message } : { err },
    );
  }
}

export function useAuth(): AuthState {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [providers, setProviders] = useState<readonly AuthProviderSummary[]>([]);
  const [providersLoading, setProvidersLoading] = useState<boolean>(true);

  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollGenerationRef = useRef(0);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startPollingAuth = useCallback(
    (pending: PendingAuth, currentGeneration: number, maxAttempts: number, checkImmediately: boolean) => {
      let attempts = 0;
      let inFlight = false;

      const tick = () => {
        if (inFlight || !mountedRef.current || pollGenerationRef.current !== currentGeneration) {
          return;
        }

        attempts += 1;
        if (attempts > maxAttempts) {
          clearPollTimer();
          clearPendingAuth();
          setAuthUrl(null);
          setStatus('unauthenticated');
          setError('Sign-in timed out. Please try again.');
          return;
        }

        inFlight = true;
        void completeAuth(pending.provider, pending.clientRef)
          .then((result) => {
            if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
              return;
            }
            if (result.status === 'authenticated') {
              clearPollTimer();
              clearPendingAuth();
              setUser(result.user);
              setCsrfToken(result.csrfToken);
              setAuthUrl(null);
              setError(null);
              setStatus('authenticated');
            }
          })
          .catch((err: unknown) => {
            if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
              return;
            }
            clearPollTimer();
            clearPendingAuth();
            setAuthUrl(null);
            setStatus('unauthenticated');
            if (err instanceof ApiError && err.status === 429) {
              setError('Too many sign-in checks. Please wait a moment and try again.');
            } else {
              setError(err instanceof Error ? err.message : 'Sign-in failed.');
            }
          })
          .finally(() => {
            inFlight = false;
          });
      };

      if (checkImmediately) {
        tick();
      }
      pollTimerRef.current = setInterval(tick, POLL_INTERVAL_MS);
    },
    [clearPollTimer],
  );

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    const callbackErrorCode = takeAuthErrorParam();

    stripLegacyPopupParam();

    fetchAuthMe()
      .then((res) => {
        if (cancelled) {
          return;
        }
        if (res.authenticated) {
          clearPendingAuth();
          setUser(res.user);
          setCsrfToken(res.csrfToken);
          setStatus('authenticated');
          setError(null);
        } else {
          setUser(null);
          setCsrfToken(null);
          const pending = readPendingAuth();
          if (callbackErrorCode !== null) {
            // The identity provider sent the browser back with a refusal; show it instead of polling.
            clearPendingAuth();
            setStatus('unauthenticated');
            setError(describeAuthError(callbackErrorCode));
          } else if (pending !== null) {
            pollGenerationRef.current += 1;
            const currentGeneration = pollGenerationRef.current;
            setStatus('signing_in');
            setError(null);
            startPollingAuth(pending, currentGeneration, REDIRECT_RESUME_POLL_ATTEMPTS, true);
          } else {
            setStatus('unauthenticated');
            setError(null);
          }
        }
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setUser(null);
        setCsrfToken(null);
        setStatus('unauthenticated');
        setError(err instanceof Error ? err.message : 'Unable to verify session.');
      });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      pollGenerationRef.current += 1;
      clearPollTimer();
    };
  }, [clearPollTimer, startPollingAuth]);

  useEffect(() => {
    let cancelled = false;
    fetchAuthProviders()
      .then((res) => {
        if (!cancelled) {
          setProviders(res.providers);
          setProvidersLoading(false);
        }
      })
      .catch((err: unknown) => {
        console.warn(
          '[auth] failed to load sign-in providers; falling back to Plex',
          err instanceof Error ? { message: err.message } : { err },
        );
        if (!cancelled) {
          setProviders(FALLBACK_PROVIDERS);
          setProvidersLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const cancelSignIn = useCallback(() => {
    pollGenerationRef.current += 1;
    clearPollTimer();
    clearPendingAuth();
    setAuthUrl(null);
    setStatus('unauthenticated');
  }, [clearPollTimer]);

  const signInWith = useCallback(
    async (providerId: string) => {
      pollGenerationRef.current += 1;
      const currentGeneration = pollGenerationRef.current;
      clearPollTimer();
      clearPendingAuth();
      setError(null);

      let started: Awaited<ReturnType<typeof startAuth>>;
      try {
        started = await startAuth(providerId, { forwardUrl: buildForwardUrl() });
      } catch (err: unknown) {
        if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
          return;
        }
        setAuthUrl(null);
        setStatus('unauthenticated');
        setError(err instanceof Error ? err.message : 'Failed to start sign-in.');
        return;
      }

      if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
        return;
      }

      storePendingAuth(providerId, started.clientRef);
      setAuthUrl(started.authUrl);
      setStatus('signing_in');
      window.location.assign(started.authUrl);
    },
    [clearPollTimer],
  );

  const signInWithPlex = useCallback(() => signInWith('plex'), [signInWith]);

  const signInWithCredentials = useCallback(
    async (providerId: string, username: string, password: string) => {
      pollGenerationRef.current += 1;
      const currentGeneration = pollGenerationRef.current;
      clearPollTimer();
      clearPendingAuth();
      setError(null);

      try {
        const result = await postCredentials(providerId, username, password);
        if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
          return;
        }
        if (result.status === 'authenticated') {
          setUser(result.user);
          setCsrfToken(result.csrfToken);
          setAuthUrl(null);
          setError(null);
          setStatus('authenticated');
        } else {
          setStatus('unauthenticated');
          setError('Sign-in did not complete. Please try again.');
        }
      } catch (err: unknown) {
        if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
          return;
        }
        setStatus('unauthenticated');
        if (err instanceof ApiError && err.status === 401) {
          setError('Invalid username or password');
        } else if (err instanceof ApiError && err.status === 429) {
          setError('Too many sign-in attempts. Please wait a moment and try again.');
        } else {
          setError(err instanceof Error ? err.message : 'Sign-in failed.');
        }
      }
    },
    [clearPollTimer],
  );

  const signOutWith = useCallback(
    async (logoutFn: (token: string) => Promise<void>) => {
      pollGenerationRef.current += 1;
      clearPollTimer();
      try {
        if (csrfToken) {
          await logoutFn(csrfToken);
        }
        if (mountedRef.current) {
          setError(null);
        }
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to sign out.');
        }
      } finally {
        if (mountedRef.current) {
          setUser(null);
          setCsrfToken(null);
          setAuthUrl(null);
          setStatus('unauthenticated');
        }
      }
    },
    [clearPollTimer, csrfToken],
  );

  const signOut = useCallback(async () => {
    await signOutWith(postLogout);
  }, [signOutWith]);

  const signOutAll = useCallback(async () => {
    await signOutWith(postLogoutAll);
  }, [signOutWith]);

  return {
    status,
    user,
    csrfToken,
    error,
    authUrl,
    providers,
    providersLoading,
    signInWith,
    signInWithCredentials,
    signInWithPlex,
    cancelSignIn,
    signOut,
    signOutAll,
  };
}
