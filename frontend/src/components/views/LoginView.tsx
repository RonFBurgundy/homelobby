import { useState } from 'react';
import { ExternalLink, LogIn, X } from 'lucide-react';

export interface LoginViewProps {
  readonly appName?: string;
  readonly appLogoUrl?: string | null;
  readonly logoScale?: number;
  readonly loginArtUrl?: string | null;
  readonly status: 'unauthenticated' | 'signing_in';
  readonly authUrl: string | null;
  readonly error: string | null;
  readonly onSignIn: () => void;
  readonly onCancel: () => void;
}

export function LoginView({
  appName = 'Home Lobby',
  appLogoUrl = null,
  logoScale = 1,
  loginArtUrl = null,
  status,
  authUrl,
  error,
  onSignIn,
  onCancel,
}: LoginViewProps): JSX.Element {
  const [logoFailed, setLogoFailed] = useState<boolean>(false);
  return (
    <div className="relative flex h-dvh items-center justify-center bg-[var(--bg-canvas)] p-4 text-[var(--text-primary)]">
      {loginArtUrl ? (
        <>
          <img
            src={loginArtUrl}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div aria-hidden="true" className="absolute inset-0 bg-obsidian/70" />
        </>
      ) : null}
      <section
        aria-label="Sign in"
        className="relative w-full rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-6 sm:max-w-md"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)]">
            {appLogoUrl && !logoFailed ? (
              <img
                src={appLogoUrl}
                alt={`${appName} logo`}
                onError={() => setLogoFailed(true)}
                className="h-8 w-8 object-contain"
                style={{ transform: `scale(${logoScale})` }}
              />
            ) : (
              <img src="/logo-mark.svg" alt="" aria-hidden="true" className="h-8 w-8 object-contain" />
            )}
          </div>
          <div>
            <h1 className="text-base font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              {appName}
            </h1>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Sign in with your Plex account to access services, status, and stats.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </div>
        )}

        <div className="mt-6">
          {status === 'signing_in' ? (
            <div className="space-y-3">
              <div
                role="status"
                className="flex items-center gap-2 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2.5 text-xs text-amber"
              >
                <span
                  className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber shadow-led-amber"
                  aria-hidden="true"
                />
                <span>Waiting for Plex authorization...</span>
              </div>

              {authUrl && (
                <a
                  href={authUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="tape-deck-btn h-10 w-full px-4 text-xs text-amber"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>Open Plex Sign-In</span>
                </a>
              )}

              <button
                type="button"
                onClick={onCancel}
                className="tape-deck-btn h-10 w-full px-4 text-xs"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="tape-deck-btn h-10 w-full px-4 text-xs text-[var(--text-primary)]"
            >
              <span className="tape-deck-indicator" aria-hidden="true" />
              <LogIn className="h-4 w-4 text-amber" aria-hidden="true" />
              <span>Sign in with Plex</span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
