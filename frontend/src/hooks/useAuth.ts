import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthUser } from '@homelobby/shared';
import {
  ApiError,
  fetchAuthMe,
  pollPlexPin,
  postLogout,
  postLogoutAll,
  startPlexPin,
} from '../services';

export type AuthStatus = 'loading' | 'unauthenticated' | 'signing_in' | 'authenticated';

export interface AuthState {
  readonly status: AuthStatus;
  readonly user: AuthUser | null;
  readonly csrfToken: string | null;
  readonly error: string | null;
  readonly authUrl: string | null;
  readonly signInWithPlex: () => Promise<void>;
  readonly cancelSignIn: () => void;
  readonly signOut: () => Promise<void>;
  readonly signOutAll: () => Promise<void>;
}

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 90;
const REDIRECT_RESUME_POLL_ATTEMPTS = 30;
const PLEX_PIN_STORAGE_KEY = 'homelobby:plexPin';
const PLEX_PIN_MAX_AGE_MS = 10 * 60 * 1000;
const PLEX_POPUP_COMPLETE_PARAM = 'plex_auth_complete';

function prefersRedirectFlow(): boolean {
  try {
    return (
      window.matchMedia('(pointer: coarse)').matches ||
      window.matchMedia('(max-width: 640px)').matches ||
      window.matchMedia('(display-mode: standalone)').matches
    );
  } catch {
    return false;
  }
}

function storePendingPin(pinId: number): void {
  try {
    window.sessionStorage.setItem(
      PLEX_PIN_STORAGE_KEY,
      JSON.stringify({ pinId, at: Date.now() }),
    );
  } catch {
    // Storage unavailable (private mode); redirect sign-in cannot resume.
  }
}

function clearPendingPin(): void {
  try {
    window.sessionStorage.removeItem(PLEX_PIN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function readPendingPin(): number | null {
  try {
    const raw = window.sessionStorage.getItem(PLEX_PIN_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { pinId?: unknown }).pinId === 'number' &&
      typeof (parsed as { at?: unknown }).at === 'number' &&
      Date.now() - (parsed as { at: number }).at < PLEX_PIN_MAX_AGE_MS
    ) {
      return (parsed as { pinId: number }).pinId;
    }
    clearPendingPin();
    return null;
  } catch {
    return null;
  }
}

function buildForwardUrl(isPopup: boolean): string {
  const url = new URL(`${window.location.origin}${window.location.pathname}`);
  if (isPopup) {
    url.searchParams.set(PLEX_POPUP_COMPLETE_PARAM, '1');
  }
  return url.toString();
}

function handlePopupReturnIfNeeded(): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(PLEX_POPUP_COMPLETE_PARAM) !== '1') {
      return;
    }
    window.close();
    // If the browser refused to close (e.g. opened in a normal tab), clean up the URL.
    url.searchParams.delete(PLEX_POPUP_COMPLETE_PARAM);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore URL/history errors in restricted contexts.
  }
}

export function useAuth(): AuthState {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollGenerationRef = useRef(0);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const closePopup = useCallback(() => {
    if (popupRef.current && !popupRef.current.closed) {
      popupRef.current.close();
    }
    popupRef.current = null;
  }, []);

  const startPollingPin = useCallback(
    (pinId: number, currentGeneration: number, maxAttempts: number, checkImmediately: boolean) => {
      let attempts = 0;
      let inFlight = false;

      const tick = () => {
        if (inFlight || !mountedRef.current || pollGenerationRef.current !== currentGeneration) {
          return;
        }

        const popupClosed = popupRef.current !== null && popupRef.current.closed;
        attempts += 1;
        if (attempts > maxAttempts) {
          clearPollTimer();
          closePopup();
          clearPendingPin();
          setAuthUrl(null);
          setStatus('unauthenticated');
          setError('Plex sign-in timed out. Please try again.');
          return;
        }

        inFlight = true;
        void pollPlexPin(pinId)
          .then((result) => {
            if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
              return;
            }
            if (result.status === 'authenticated') {
              clearPollTimer();
              closePopup();
              clearPendingPin();
              setUser(result.user);
              setCsrfToken(result.csrfToken);
              setAuthUrl(null);
              setError(null);
              setStatus('authenticated');
              return;
            }
            if (popupClosed) {
              clearPollTimer();
              popupRef.current = null;
              clearPendingPin();
              setAuthUrl(null);
              setStatus('unauthenticated');
            }
          })
          .catch((err: unknown) => {
            if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
              return;
            }
            clearPollTimer();
            closePopup();
            clearPendingPin();
            setAuthUrl(null);
            setStatus('unauthenticated');
            if (err instanceof ApiError && err.status === 429) {
              setError('Too many sign-in checks. Please wait a moment and try again.');
            } else {
              setError(err instanceof Error ? err.message : 'Plex sign-in failed.');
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
    [clearPollTimer, closePopup],
  );

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    handlePopupReturnIfNeeded();

    fetchAuthMe()
      .then((res) => {
        if (cancelled) {
          return;
        }
        if (res.authenticated) {
          clearPendingPin();
          setUser(res.user);
          setCsrfToken(res.csrfToken);
          setStatus('authenticated');
          setError(null);
        } else {
          setUser(null);
          setCsrfToken(null);
          const pendingPinId = readPendingPin();
          if (pendingPinId !== null) {
            pollGenerationRef.current += 1;
            const currentGeneration = pollGenerationRef.current;
            setStatus('signing_in');
            setError(null);
            startPollingPin(pendingPinId, currentGeneration, REDIRECT_RESUME_POLL_ATTEMPTS, true);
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
      closePopup();
    };
  }, [clearPollTimer, closePopup, startPollingPin]);

  const cancelSignIn = useCallback(() => {
    pollGenerationRef.current += 1;
    clearPollTimer();
    closePopup();
    clearPendingPin();
    setAuthUrl(null);
    setStatus('unauthenticated');
  }, [clearPollTimer, closePopup]);

  const signInWithPlex = useCallback(async () => {
    pollGenerationRef.current += 1;
    const currentGeneration = pollGenerationRef.current;
    clearPollTimer();
    closePopup();
    clearPendingPin();
    setError(null);

    const redirectFlow = prefersRedirectFlow();
    let popup: Window | null = null;
    if (!redirectFlow) {
      const width = 600;
      const height = 700;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;
      popup = window.open(
        '',
        'plexAuthPopup',
        `width=${width},height=${height},left=${left},top=${top},status=0,toolbar=0,menubar=0`,
      );
      if (popup) {
        try {
          popup.document.title = 'Plex sign-in';
          // The popup is a separate document without our stylesheet, so pass resolved theme values.
          const rootStyle = getComputedStyle(document.documentElement);
          const canvas = rootStyle.getPropertyValue('--bg-canvas').trim();
          const secondary = rootStyle.getPropertyValue('--text-secondary').trim();
          popup.document.body.style.cssText = `background:${canvas};color:${secondary};font:14px monospace;display:flex;align-items:center;justify-content:center;height:100vh;margin:0`;
          popup.document.body.textContent = 'Connecting to Plex...';
        } catch {
          // Placeholder is cosmetic; leave the blank page.
        }
      }
    }
    popupRef.current = popup;

    const useSameTabRedirect = redirectFlow || popup === null;
    const forwardUrl = buildForwardUrl(!useSameTabRedirect);

    let pin: Awaited<ReturnType<typeof startPlexPin>>;
    try {
      pin = await startPlexPin({ forwardUrl });
    } catch (err: unknown) {
      closePopup();
      if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
        return;
      }
      setAuthUrl(null);
      setStatus('unauthenticated');
      setError(err instanceof Error ? err.message : 'Failed to start Plex sign-in.');
      return;
    }

    if (!mountedRef.current || pollGenerationRef.current !== currentGeneration) {
      closePopup();
      return;
    }

    if (useSameTabRedirect) {
      storePendingPin(pin.pinId);
      setAuthUrl(pin.authUrl);
      setStatus('signing_in');
      window.location.assign(pin.authUrl);
      return;
    }

    if (popup && !popup.closed) {
      popup.location.href = pin.authUrl;
    } else {
      popupRef.current = null;
      storePendingPin(pin.pinId);
      setAuthUrl(pin.authUrl);
      setStatus('signing_in');
      window.location.assign(pin.authUrl);
      return;
    }

    setAuthUrl(pin.authUrl);
    setStatus('signing_in');
    startPollingPin(pin.pinId, currentGeneration, MAX_POLL_ATTEMPTS, false);
  }, [clearPollTimer, closePopup, startPollingPin]);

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
    signInWithPlex,
    cancelSignIn,
    signOut,
    signOutAll,
  };
}
