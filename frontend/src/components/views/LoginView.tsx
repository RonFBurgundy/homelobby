import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, KeyRound, LogIn, X, Smartphone } from 'lucide-react';
import type { AuthProviderSummary, MfaVerifyRequest } from '@homelobby/shared';
import { CodeProofForm } from './CodeProofForm';
import { QUICK_CONNECT_PROVIDER_ID, buildStaticGuideSteps } from './guides';
import type { CodeChallenge } from '../../hooks/useAuth';

export interface LoginViewProps {
  readonly appName?: string;
  readonly appLogoUrl?: string | null;
  readonly logoScale?: number;
  readonly loginArtUrl?: string | null;
  readonly status: 'unauthenticated' | 'signing_in' | 'mfa_required';
  readonly authUrl: string | null;
  /** Set while a code provider waits for the user to enter its code on a signed-in device. */
  readonly codeChallenge?: CodeChallenge | null;
  readonly error: string | null;
  readonly providers: readonly AuthProviderSummary[];
  readonly providersLoading?: boolean;
  readonly onSignIn: (providerId: string) => void;
  readonly onCredentials: (providerId: string, username: string, password: string) => Promise<void>;
  readonly onCancel: () => void;
  /** Second sign-in step: called with the entered authenticator or recovery code. */
  readonly onMfaSubmit?: (proof: MfaVerifyRequest) => Promise<void>;
}

/** Plain-language steps for Quick Connect, shown before sign-in because the Guides page needs an account. */
export function QuickConnectHelp(): JSX.Element {
  const steps = buildStaticGuideSteps('quick-connect');
  return (
    <details className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-xs text-[var(--text-secondary)]">
      <summary className="cursor-pointer text-amber">How does this work?</summary>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5">
        {steps.map((step) => (
          <li key={step.id}>
            <span className="font-semibold text-[var(--text-primary)]">{step.title}.</span> {step.text}
          </li>
        ))}
      </ol>
    </details>
  );
}

function CredentialsForm({
  provider,
  onSubmit,
}: {
  readonly provider: AuthProviderSummary;
  readonly onSubmit: (providerId: string, username: string, password: string) => Promise<void>;
}): JSX.Element {
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [pending, setPending] = useState<boolean>(false);
  const userId = `login-${provider.id}-username`;
  const passId = `login-${provider.id}-password`;

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (pending || username.trim().length === 0 || password.length === 0) {
      return;
    }
    setPending(true);
    void onSubmit(provider.id, username.trim(), password).finally(() => {
      // The password is never kept after an attempt.
      setPassword('');
      setPending(false);
    });
  };

  const inputClass =
    'mt-1 h-10 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] px-3 text-sm text-[var(--text-primary)] focus:border-amber focus:outline-none';

  return (
    <form
      onSubmit={handleSubmit}
      aria-label={`Sign in with ${provider.label}`}
      className="space-y-3"
    >
      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
        {provider.label}
      </p>
      <div>
        <label htmlFor={userId} className="text-xs text-[var(--text-secondary)]">
          Username
        </label>
        <input
          id={userId}
          name="username"
          type="text"
          autoComplete="username"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          disabled={pending}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor={passId} className="text-xs text-[var(--text-secondary)]">
          Password
        </label>
        <input
          id={passId}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={pending}
          className={inputClass}
        />
      </div>
      <button
        type="submit"
        disabled={pending}
        className="tape-deck-btn h-10 w-full px-4 text-xs text-[var(--text-primary)] disabled:opacity-50"
      >
        <KeyRound className="h-4 w-4 text-amber" aria-hidden="true" />
        <span>{pending ? 'Signing in...' : `Sign in with ${provider.label}`}</span>
      </button>
    </form>
  );
}

function secondsLeft(expiresAtMs: number): number {
  return Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function CodeChallengePanel({ challenge }: { readonly challenge: CodeChallenge }): JSX.Element {
  const [remaining, setRemaining] = useState<number>(() => secondsLeft(challenge.expiresAtMs));
  useEffect(() => {
    setRemaining(secondsLeft(challenge.expiresAtMs));
    const timer = setInterval(() => setRemaining(secondsLeft(challenge.expiresAtMs)), 1000);
    return () => clearInterval(timer);
  }, [challenge.expiresAtMs]);

  return (
    <div className="space-y-2 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] p-4 text-center">
      <p className="flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
        <Smartphone className="h-4 w-4 text-amber" aria-hidden="true" />
        <span>
          {challenge.instructions ?? 'Enter this code on a device that is already signed in.'}
        </span>
      </p>
      <p
        aria-label={`Sign-in code ${challenge.code.split('').join(' ')}`}
        className="select-all font-mono text-3xl font-semibold tracking-[0.3em] text-amber"
      >
        {challenge.code}
      </p>
      <p className="text-xs text-[var(--text-secondary)]">
        {remaining > 0 ? `Code expires in ${formatCountdown(remaining)}` : 'This code has expired.'}
      </p>
    </div>
  );
}

export function LoginView({
  appName = 'Home Lobby',
  appLogoUrl = null,
  logoScale = 1,
  loginArtUrl = null,
  status,
  authUrl,
  codeChallenge = null,
  error,
  providers,
  providersLoading = false,
  onSignIn,
  onCredentials,
  onCancel,
  onMfaSubmit,
}: LoginViewProps): JSX.Element {
  const [logoFailed, setLogoFailed] = useState<boolean>(false);
  const [mfaPending, setMfaPending] = useState<boolean>(false);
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
              Sign in to access services, status, and stats.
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
          {status === 'mfa_required' ? (
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Two-step verification
              </p>
              <CodeProofForm
                idPrefix="login-mfa"
                submitLabel="Verify and sign in"
                pending={mfaPending}
                onSubmit={(proof) => {
                  setMfaPending(true);
                  void (onMfaSubmit?.(proof) ?? Promise.resolve()).finally(() => setMfaPending(false));
                }}
                onCancel={onCancel}
              />
            </div>
          ) : status === 'signing_in' ? (
            <div className="space-y-3">
              <div
                role="status"
                className="flex items-center gap-2 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2.5 text-xs text-amber"
              >
                <span
                  className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber shadow-led-amber"
                  aria-hidden="true"
                />
                <span>Waiting for sign-in authorization...</span>
              </div>

              {codeChallenge && <CodeChallengePanel challenge={codeChallenge} />}

              {authUrl && (
                <a
                  href={authUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="tape-deck-btn h-10 w-full px-4 text-xs text-amber"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>Open Sign-In Page</span>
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
          ) : providersLoading ? (
            <div role="status" className="text-xs text-[var(--text-secondary)]">
              Loading sign-in options...
            </div>
          ) : (
            <div className="space-y-4">
              {providers
                .filter((p) => p.kind === 'redirect')
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSignIn(p.id)}
                    className="tape-deck-btn h-10 w-full px-4 text-xs text-[var(--text-primary)]"
                  >
                    <span className="tape-deck-indicator" aria-hidden="true" />
                    <LogIn className="h-4 w-4 text-amber" aria-hidden="true" />
                    <span>Sign in with {p.label}</span>
                  </button>
                ))}
              {providers
                .filter((p) => p.kind === 'code')
                .map((p) => (
                  <div key={p.id} className="space-y-2">
                    <button
                      type="button"
                      onClick={() => onSignIn(p.id)}
                      aria-label={`Use ${p.label}`}
                      className="tape-deck-btn h-10 w-full px-4 text-xs text-[var(--text-primary)]"
                    >
                      <span className="tape-deck-indicator" aria-hidden="true" />
                      <Smartphone className="h-4 w-4 text-amber" aria-hidden="true" />
                      <span>Use {p.label}</span>
                    </button>
                    {p.id === QUICK_CONNECT_PROVIDER_ID && <QuickConnectHelp />}
                  </div>
                ))}
              {providers
                .filter((p) => p.kind === 'credentials')
                .map((p) => (
                  <CredentialsForm key={p.id} provider={p} onSubmit={onCredentials} />
                ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
