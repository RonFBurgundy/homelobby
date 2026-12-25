import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Download, ShieldCheck } from 'lucide-react';
import type { MfaVerifyRequest } from '@homelobby/shared';
import {
  ApiError,
  confirmTotpSetup,
  copyText,
  disableTotp,
  fetchGuidesConfig,
  fetchTotpStatus,
  regenerateRecoveryCodes,
  startTotpSetup,
} from '../../../services';
import { safeHref } from '../../../lib';
import { StatusChip, useToast } from '../../ui';
import { CodeProofForm } from '../CodeProofForm';
import { buildStaticGuideSteps } from '../guides';

export type SecurityView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'off' }
  | { readonly kind: 'setup'; readonly otpauthUri: string; readonly secretBase32: string }
  | { readonly kind: 'codes'; readonly recoveryCodes: readonly string[] }
  | { readonly kind: 'on'; readonly recoveryCodesRemaining: number }
  | { readonly kind: 'ask'; readonly action: 'disable' | 'regenerate'; readonly recoveryCodesRemaining: number };

export interface SecurityPanelProps {
  readonly view: SecurityView;
  readonly pending: boolean;
  /** Inline error for the current action (wrong code, expired setup, ...). */
  readonly error: string | null;
  /** True when the server rejected the action because the session is not recent enough. */
  readonly reauthRequired?: boolean;
  /** Sign out so the user can sign in again with a fresh session. */
  readonly onSignOut?: () => void;
  /** Shown above everything when an admin must set this up before using the app. */
  readonly required?: boolean;
  /** Show the inline "How do I set this up?" help; off where the sign-in already has a second step. */
  readonly showHelp?: boolean;
  /** Renders the QR code for a setup URI; injected so the panel stays pure for tests. */
  readonly renderQr?: (uri: string) => JSX.Element;
  readonly onBegin: () => void;
  readonly onConfirm: (code: string) => void;
  readonly onCancelSetup: () => void;
  readonly onDismissCodes: () => void;
  readonly onAsk: (action: 'disable' | 'regenerate') => void;
  readonly onCancelAsk: () => void;
  readonly onProof: (proof: MfaVerifyRequest) => void;
}

const CARD_CLASS = 'space-y-4 rounded-card border border-line-subtle bg-card p-4';
const ERROR_CLASS =
  'break-words rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error';

function recoveryCodesText(codes: readonly string[]): string {
  return `Home Lobby recovery codes\nEach code works once. Keep them somewhere safe.\n\n${codes.join('\n')}\n`;
}

function downloadRecoveryCodes(codes: readonly string[]): void {
  const url = URL.createObjectURL(new Blob([recoveryCodesText(codes)], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'home-lobby-recovery-codes.txt';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** The setup guide, inline: this tab also shows on the required-setup screen, where Guides is out of reach. */
export function AuthenticatorHelp(): JSX.Element {
  const steps = buildStaticGuideSteps('authenticator').filter((step) => step.action === undefined);
  return (
    <details className="rounded-ctl border border-line bg-elevated px-3 py-2 text-xs text-ink-secondary">
      <summary className="cursor-pointer text-amber">How do I set this up?</summary>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5">
        {steps.map((step) => (
          <li key={step.id}>
            <span className="font-semibold text-ink">{step.title}.</span> {step.text}
            {step.links && step.links.length > 0 ? (
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {step.links.map((link) => {
                  const href = safeHref(link.url);
                  return (
                    <li key={link.url}>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-amber underline underline-offset-2"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <span className="text-ink-secondary">{link.label}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** Pure presentation of the Security tab; no fetching. */
export function SecurityPanel({
  view,
  pending,
  error,
  reauthRequired = false,
  onSignOut,
  required = false,
  showHelp = true,
  renderQr,
  onBegin,
  onConfirm,
  onCancelSetup,
  onDismissCodes,
  onAsk,
  onCancelAsk,
  onProof,
}: SecurityPanelProps): JSX.Element {
  const [copied, setCopied] = useState<boolean>(false);
  const errorBlock = error ? (
    <div role="alert" className={ERROR_CLASS}>
      <p>{error}</p>
      {reauthRequired && onSignOut ? (
        <button
          type="button"
          onClick={onSignOut}
          disabled={pending}
          className="tape-deck-btn mt-3 inline-flex h-11 w-full items-center justify-center px-4 text-micro text-amber disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          Sign out and sign in again
        </button>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      {required ? (
        <div role="status" className="rounded-card border border-amber/40 bg-amber/10 p-3 text-xs text-amber">
          An admin on this site must set up an authenticator app before using the rest of the app.
        </div>
      ) : null}
      <section aria-labelledby="security-totp-title" className={CARD_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="security-totp-title" className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ShieldCheck className="h-4 w-4 text-amber" aria-hidden="true" />
            Authenticator app
          </h3>
          {view.kind === 'on' || view.kind === 'ask' ? <StatusChip tone="success" label="On" /> : null}
          {view.kind === 'off' ? <StatusChip tone="neutral" label="Off" /> : null}
        </div>

        {view.kind === 'loading' ? (
          <div role="status" aria-label="Loading…" className="min-h-[9rem] space-y-3">
            <div className="h-4 w-3/4 animate-pulse rounded-ctl bg-elevated" />
            <div className="h-4 w-1/2 animate-pulse rounded-ctl bg-elevated" />
            <div className="h-11 w-48 animate-pulse rounded-ctl bg-elevated" />
          </div>
        ) : null}

        {view.kind === 'error' ? (
          <div role="alert" className={ERROR_CLASS}>
            {view.message}
          </div>
        ) : null}

        {view.kind === 'off' ? (
          <>
            <p className="text-xs text-ink-secondary">
              Ask for a 6-digit code from an authenticator app (Aegis, 1Password, Google Authenticator and the like)
              each time you sign in. Sign-ins through a provider that already asks for its own second step skip this
              when your admin allows it.
            </p>
            {showHelp ? <AuthenticatorHelp /> : null}
            <button
              type="button"
              onClick={onBegin}
              disabled={pending}
              className="tape-deck-btn inline-flex h-11 w-full items-center justify-center px-4 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              {pending ? 'Working…' : 'Set up authenticator app'}
            </button>
            {errorBlock}
          </>
        ) : null}

        {view.kind === 'setup' ? (
          <div className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-xs text-ink-secondary">
              <li>Scan the QR code with your authenticator app, or type the key in by hand.</li>
              <li>Enter the 6-digit code the app shows to finish.</li>
            </ol>
            <div className="flex flex-col items-start gap-4 sm:flex-row">
              {renderQr ? renderQr(view.otpauthUri) : null}
              <div className="min-w-0 space-y-1">
                <p className="text-micro uppercase tracking-wider text-ink-muted">Key for manual entry</p>
                <code
                  aria-label="Setup key"
                  className="block break-all rounded-ctl border border-line bg-elevated px-2 py-1.5 font-mono text-xs text-ink"
                >
                  {view.secretBase32.replace(/(.{4})/g, '$1 ').trim()}
                </code>
              </div>
            </div>
            <CodeProofForm
              idPrefix="security-confirm"
              submitLabel="Turn on"
              codeOnly
              pending={pending}
              onSubmit={(proof) => {
                if ('code' in proof) onConfirm(proof.code);
              }}
              onCancel={onCancelSetup}
            />
            {errorBlock}
          </div>
        ) : null}

        {view.kind === 'codes' ? (
          <div className="space-y-3">
            <p className="text-xs text-ink-secondary">
              Save these recovery codes now. Each works once if you lose your phone, and they will not be shown again.
            </p>
            <ul
              aria-label="Recovery codes"
              className="grid grid-cols-1 gap-1 rounded-ctl border border-line bg-elevated p-3 font-mono text-sm text-ink sm:grid-cols-2"
            >
              {view.recoveryCodes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => {
                  void copyText(view.recoveryCodes.join('\n')).then((outcome) => setCopied(outcome === 'copied'));
                }}
                className="tape-deck-btn inline-flex h-11 w-full items-center justify-center gap-2 px-4 text-micro text-ink-secondary sm:w-auto"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => downloadRecoveryCodes(view.recoveryCodes)}
                className="tape-deck-btn inline-flex h-11 w-full items-center justify-center gap-2 px-4 text-micro text-ink-secondary sm:w-auto"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download .txt
              </button>
              <button
                type="button"
                onClick={onDismissCodes}
                className="tape-deck-btn inline-flex h-11 w-full items-center justify-center px-4 text-micro text-amber sm:w-auto"
              >
                I have saved them
              </button>
            </div>
          </div>
        ) : null}

        {view.kind === 'on' ? (
          <>
            <p className="text-xs text-ink-secondary">
              {`You will be asked for a code when you sign in. ${view.recoveryCodesRemaining} recovery ${
                view.recoveryCodesRemaining === 1 ? 'code' : 'codes'
              } left.`}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => onAsk('regenerate')}
                className="tape-deck-btn inline-flex h-11 w-full items-center justify-center px-4 text-micro text-ink-secondary sm:w-auto"
              >
                New recovery codes
              </button>
              <button
                type="button"
                onClick={() => onAsk('disable')}
                className="tape-deck-btn inline-flex h-11 w-full items-center justify-center px-4 text-micro text-status-error sm:w-auto"
              >
                Turn off
              </button>
            </div>
            {errorBlock}
          </>
        ) : null}

        {view.kind === 'ask' ? (
          <div className="space-y-3">
            <p className="text-xs text-ink-secondary">
              {view.action === 'disable'
                ? 'Enter a code to turn off the authenticator app.'
                : 'Enter a code to replace your recovery codes. The old ones stop working.'}
            </p>
            <CodeProofForm
              idPrefix={`security-${view.action}`}
              submitLabel={view.action === 'disable' ? 'Turn off' : 'Make new codes'}
              pending={pending}
              onSubmit={onProof}
              onCancel={onCancelAsk}
            />
            {errorBlock}
          </div>
        ) : null}
      </section>
    </div>
  );
}

/** QR code rendered client-side from the otpauth URI; the key never leaves the browser. */
export function QrImage({ uri }: { readonly uri: string }): JSX.Element {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState<boolean>(false);
  useEffect(() => {
    let cancelled = false;
    setSrc(null);
    setFailed(false);
    void import('qrcode')
      .then((qr) => qr.toDataURL(uri, { margin: 1, width: 192, errorCorrectionLevel: 'M' }))
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch((err: unknown) => {
        console.error('Unable to draw the authenticator QR code', err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [uri]);

  if (failed) {
    return <p className="text-xs text-ink-secondary">The QR code could not be drawn. Use the key instead.</p>;
  }
  if (!src) {
    return <div aria-hidden="true" className="h-48 w-48 shrink-0 animate-pulse rounded-ctl bg-elevated" />;
  }
  return (
    <img
      src={src}
      alt="QR code for your authenticator app"
      width={192}
      height={192}
      className="h-48 w-48 shrink-0 rounded-ctl border border-line bg-paper"
    />
  );
}

export interface ConnectedSecurityTabProps {
  readonly csrfToken: string | null;
  /** Called once the user confirms they saved their recovery codes (the end of enrolment). */
  readonly onCodesSaved?: () => void;
  readonly onSignOut?: () => void;
  readonly required?: boolean;
}

function messageOf(err: unknown, fallback: string): string {
  return err instanceof ApiError || err instanceof Error ? err.message : fallback;
}

export function ConnectedSecurityTab({
  csrfToken,
  onCodesSaved,
  onSignOut,
  required,
}: ConnectedSecurityTabProps): JSX.Element {
  const toast = useToast();
  const [view, setView] = useState<SecurityView>({ kind: 'loading' });
  const [pending, setPending] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reauthRequired, setReauthRequired] = useState<boolean>(false);
  const [showHelp, setShowHelp] = useState<boolean>(required === true);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    Promise.allSettled([fetchTotpStatus(), fetchGuidesConfig()]).then(([totpResult, guidesResult]) => {
      if (!mountedRef.current) return;
      if (guidesResult.status === 'fulfilled') {
        setShowHelp(required === true || guidesResult.value.authenticatorRecommended);
      } else {
        console.warn('Unable to check whether to suggest an authenticator app', guidesResult.reason);
        setShowHelp(true);
      }
      if (totpResult.status === 'fulfilled') {
        const status = totpResult.value;
        setView(status.enabled ? { kind: 'on', recoveryCodesRemaining: status.recoveryCodesRemaining } : { kind: 'off' });
      } else {
        console.error('Unable to load authenticator status', totpResult.reason);
        setView({ kind: 'error', message: messageOf(totpResult.reason, 'Unable to load security settings.') });
      }
    });
  }, [required]);

  useEffect(() => {
    load();
  }, [load]);

  const run = useCallback(
    async (work: () => Promise<void>, failure: string, toastOnError = false): Promise<void> => {
      setPending(true);
      setError(null);
      setReauthRequired(false);
      try {
        await work();
      } catch (err: unknown) {
        console.warn('Authenticator request failed', err instanceof Error ? { message: err.message } : { err });
        if (!mountedRef.current) return;
        const msg = messageOf(err, failure);
        const needsReauth = err instanceof ApiError && err.code === 'reauth_required';
        if (toastOnError && !needsReauth) {
          toast.error(msg);
        } else {
          setError(msg);
          setReauthRequired(needsReauth);
        }
      } finally {
        if (mountedRef.current) setPending(false);
      }
    },
    [toast],
  );

  const token = csrfToken ?? '';
  const remaining = view.kind === 'on' || view.kind === 'ask' ? view.recoveryCodesRemaining : 0;

  return (
    <SecurityPanel
      view={view}
      pending={pending}
      error={error}
      reauthRequired={reauthRequired}
      {...(onSignOut !== undefined ? { onSignOut } : {})}
      {...(required !== undefined ? { required } : {})}
      showHelp={showHelp}
      renderQr={(uri) => <QrImage uri={uri} />}
      onBegin={() =>
        void run(
          async () => {
            const setup = await startTotpSetup(token);
            if (mountedRef.current) setView({ kind: 'setup', ...setup });
          },
          'Could not start setup.',
          true,
        )
      }
      onConfirm={(code) =>
        void run(async () => {
          const result = await confirmTotpSetup(code, token);
          if (mountedRef.current) setView({ kind: 'codes', recoveryCodes: result.recoveryCodes });
        }, 'That code did not work.')
      }
      onCancelSetup={() => {
        setError(null);
        setReauthRequired(false);
        setView({ kind: 'off' });
      }}
      onDismissCodes={() => {
        setError(null);
        setReauthRequired(false);
        load();
        onCodesSaved?.();
      }}
      onAsk={(action) => {
        setError(null);
        setReauthRequired(false);
        setView({ kind: 'ask', action, recoveryCodesRemaining: remaining });
      }}
      onCancelAsk={() => {
        setError(null);
        setReauthRequired(false);
        setView({ kind: 'on', recoveryCodesRemaining: remaining });
      }}
      onProof={(proof) =>
        void run(async () => {
          if (view.kind !== 'ask') return;
          if (view.action === 'disable') {
            await disableTotp(proof, token);
            if (mountedRef.current) setView({ kind: 'off' });
            } else {
            const result = await regenerateRecoveryCodes(proof, token);
            if (mountedRef.current) setView({ kind: 'codes', recoveryCodes: result.recoveryCodes });
          }
        }, 'That code did not work.')
      }
    />
  );
}
