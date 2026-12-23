import { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, Plug } from 'lucide-react';
import type { AdminOidcConfig, OidcConfigField, OidcDiscoveryTestResponse } from '@homelobby/shared';
import {
  copyText,
  fetchOidcConfig,
  testOidcDiscovery,
  updateOidcConfig,
} from '../services';
import { FeatureSwitch } from './FeaturesSection';
import { buildOidcPatch, draftFromConfig, type OidcDraft } from './signInForm';

const CONTROL_CLASS =
  'h-11 w-full rounded-[3px] border border-line bg-elevated px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';
const BUTTON_CLASS =
  'tape-deck-btn inline-flex h-11 items-center gap-2 px-4 text-xs text-ink disabled:cursor-not-allowed disabled:opacity-50';

interface TextFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly locked: boolean;
  readonly disabled: boolean;
  readonly type?: 'text' | 'password';
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}

function TextField({
  id,
  label,
  value,
  hint,
  locked,
  disabled,
  type = 'text',
  placeholder,
  onChange,
}: TextFieldProps): JSX.Element {
  const hintId = `${id}-hint`;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs text-ink-secondary">
        {label}
      </label>
      <input
        id={id}
        name={id}
        type={type}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        readOnly={locked}
        disabled={disabled}
        aria-describedby={locked || hint ? hintId : undefined}
        onChange={(event) => onChange(event.target.value)}
        className={CONTROL_CLASS}
      />
      {locked || hint ? (
        <p id={hintId} className="text-micro text-ink-secondary">
          {locked ? 'Set by environment (read-only).' : hint}
        </p>
      ) : null}
    </div>
  );
}

interface ToggleRowProps {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (next: boolean) => void;
}

function ToggleRow({ id, label, hint, checked, disabled, onChange }: ToggleRowProps): JSX.Element {
  return (
    <div className="flex items-start justify-between gap-3 rounded-[4px] border border-line-subtle bg-card p-3">
      <div className="min-w-0">
        <p id={id} className="text-xs text-ink">
          {label}
        </p>
        <p className="mt-0.5 text-micro text-ink-secondary">{hint}</p>
      </div>
      <FeatureSwitch labelId={id} checked={checked} disabled={disabled} busy={false} onChange={onChange} />
    </div>
  );
}

export interface OidcFormProps {
  readonly config: AdminOidcConfig;
  readonly draft: OidcDraft;
  readonly busy: boolean;
  readonly canSave: boolean;
  readonly changed: boolean;
  readonly error: string | null;
  readonly saved: boolean;
  readonly copied: boolean;
  readonly testResult: OidcDiscoveryTestResponse | null;
  readonly onChange: (next: OidcDraft) => void;
  readonly onSave: () => void;
  readonly onTest: () => void;
  readonly onCopy: () => void;
}

/** Pure presentation of the OpenID Connect sign-in settings. */
export function OidcForm({
  config,
  draft,
  busy,
  canSave,
  changed,
  error,
  saved,
  copied,
  testResult,
  onChange,
  onSave,
  onTest,
  onCopy,
}: OidcFormProps): JSX.Element {
  const locked = (field: OidcConfigField): boolean => config.envLocked.includes(field);
  const off = busy || !canSave;
  const set = (patch: Partial<OidcDraft>): void => onChange({ ...draft, ...patch });
  return (
    <section aria-labelledby="signin-oidc-title" className="space-y-3 rounded-[4px] border border-line-subtle bg-card p-3">
      <h3 id="signin-oidc-title" className="text-sm font-semibold text-ink">
        OpenID Connect
      </h3>
      <p className="text-xs text-ink-secondary">
        Let people sign in with Authentik, Authelia, Keycloak, Pocket ID or another OpenID Connect provider. Plex
        sign-in stays available.
      </p>

      <ToggleRow
        id="signin-oidc-enabled"
        label="Enable OpenID Connect sign-in"
        hint={locked('enabled') ? 'Switched on by environment variables.' : 'Shows a sign-in button on the login page.'}
        checked={draft.enabled}
        disabled={off || locked('enabled')}
        onChange={(enabled) => set({ enabled })}
      />

      <div className="space-y-1">
        <p className="text-xs text-ink-secondary">Redirect URI to register at your identity provider</p>
        <div className="flex items-center gap-2">
          <code
            data-testid="oidc-redirect-uri"
            className="min-w-0 flex-1 break-all rounded-[3px] border border-line bg-elevated px-3 py-2.5 text-xs text-ink"
          >
            {config.redirectUri}
          </code>
          <button type="button" onClick={onCopy} className={BUTTON_CLASS} aria-label="Copy redirect URI">
            <Copy className="h-4 w-4" aria-hidden="true" />
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <p className="text-micro text-ink-secondary">Scopes: openid profile email groups</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField id="signin-oidc-label" label="Button label" value={draft.label} locked={locked('label')} disabled={off} onChange={(label) => set({ label })} />
        <TextField
          id="signin-oidc-issuer"
          label="Issuer URL"
          value={draft.issuer}
          locked={locked('issuer')}
          disabled={off}
          placeholder="https://auth.example.com/application/o/homelobby/"
          hint="Exactly as the provider reports it, including any trailing slash. Must be https."
          onChange={(issuer) => set({ issuer })}
        />
        <TextField id="signin-oidc-client-id" label="Client ID" value={draft.clientId} locked={locked('clientId')} disabled={off} onChange={(clientId) => set({ clientId })} />
        <TextField
          id="signin-oidc-client-secret"
          label="Client secret"
          type="password"
          value={draft.clientSecret}
          locked={locked('clientSecret')}
          disabled={off}
          placeholder={config.secretSet ? 'A secret is set. Type to replace it.' : 'Paste the client secret'}
          hint={config.secretSet ? 'Set. The stored value is never shown.' : 'Not set yet.'}
          onChange={(clientSecret) => set({ clientSecret })}
        />
        <TextField
          id="signin-oidc-groups-claim"
          label="Groups claim"
          value={draft.groupsClaim}
          locked={locked('groupsClaim')}
          disabled={off}
          hint="Usually groups. Keycloak roles can be realm_access.roles."
          onChange={(groupsClaim) => set({ groupsClaim })}
        />
        <TextField
          id="signin-oidc-allowed-groups"
          label="Allowed groups"
          value={draft.allowedGroups}
          locked={locked('allowedGroups')}
          disabled={off}
          hint="Comma separated. Leave empty to allow everyone the provider signs in."
          onChange={(allowedGroups) => set({ allowedGroups })}
        />
        <TextField
          id="signin-oidc-admin-groups"
          label="Admin groups"
          value={draft.adminGroups}
          locked={locked('adminGroups')}
          disabled={off}
          hint="Comma separated. Members become admins; everyone else is a regular user."
          onChange={(adminGroups) => set({ adminGroups })}
        />
        <TextField
          id="signin-oidc-mfa-acr"
          locked={false}
          label="Second-step authentication levels"
          value={draft.mfaAcrValues}
          disabled={off}
          hint="Comma separated acr values your provider sends after a second step. Most providers send amr instead, which needs no setup."
          onChange={(mfaAcrValues) => set({ mfaAcrValues })}
        />
      </div>

      <ToggleRow
        id="signin-oidc-auto-register"
        label="Create new users on first sign-in"
        hint="When off, only people who already have an account can sign in."
        checked={draft.autoRegister}
        disabled={off}
        onChange={(autoRegister) => set({ autoRegister })}
      />
      <ToggleRow
        id="signin-oidc-match-email"
        label="Match existing users by verified email"
        hint="Links a new sign-in to the account that has the same verified email."
        checked={draft.matchByVerifiedEmail}
        disabled={off}
        onChange={(matchByVerifiedEmail) => set({ matchByVerifiedEmail })}
      />
      <ToggleRow
        id="signin-oidc-trust-email"
        label="Trust the provider's emails"
        hint="Treat emails as verified even when the provider says they are not. Authentik sends not verified by default."
        checked={draft.trustProviderEmails}
        disabled={off}
        onChange={(trustProviderEmails) => set({ trustProviderEmails })}
      />

      {error ? (
        <div role="alert" className="break-words rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error">
          {error}
        </div>
      ) : null}
      {testResult ? (
        <div
          role="status"
          className={`break-words rounded-[4px] border p-3 text-xs ${
            testResult.ok ? 'border-line-subtle bg-elevated text-ink-secondary' : 'border-status-error/40 bg-status-error/10 text-status-error'
          }`}
        >
          {testResult.ok ? (
            <ul className="space-y-0.5">
              <li>Discovery worked for {testResult.issuer}</li>
              <li>Authorization: {testResult.authorizationEndpoint}</li>
              <li>Token: {testResult.tokenEndpoint}</li>
              <li>Keys: {testResult.jwksUri}</li>
              <li>PKCE S256: {testResult.pkceS256 ? 'supported' : 'not supported'}</li>
              <li>Sign-out endpoint: {testResult.endSessionEndpoint ?? 'none'}</li>
            </ul>
          ) : (
            testResult.error
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onSave} disabled={off || !changed} className={`${BUTTON_CLASS} text-amber`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          <span>Save</span>
        </button>
        <button type="button" onClick={onTest} disabled={off || draft.issuer.trim() === ''} className={BUTTON_CLASS}>
          <Plug className="h-4 w-4" aria-hidden="true" />
          <span>Test discovery</span>
        </button>
        {saved ? (
          <span role="status" className="text-micro text-ink-secondary">
            Saved
          </span>
        ) : null}
      </div>
    </section>
  );
}

export interface SignInSectionProps {
  readonly csrfToken: string | null;
}

/** Admin settings for how people sign in. */
export function SignInSection({ csrfToken }: SignInSectionProps): JSX.Element {
  const [config, setConfig] = useState<AdminOidcConfig | null>(null);
  const [draft, setDraft] = useState<OidcDraft | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<OidcDiscoveryTestResponse | null>(null);

  const load = useCallback((): void => {
    setError(null);
    fetchOidcConfig()
      .then((next) => {
        setConfig(next);
        setDraft(draftFromConfig(next));
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to load sign-in settings.');
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!config || !draft) {
    return (
      <p role={error ? 'alert' : 'status'} className="text-xs text-ink-secondary">
        {error ?? 'Loading sign-in settings...'}
      </p>
    );
  }

  const patch = buildOidcPatch(draft, config);
  const changed = Object.keys(patch).length > 0;

  const save = (): void => {
    if (!csrfToken) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    updateOidcConfig(patch, csrfToken)
      .then((next) => {
        setConfig(next);
        setDraft(draftFromConfig(next));
        setSaved(true);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save sign-in settings.');
      })
      .finally(() => setBusy(false));
  };

  const test = (): void => {
    if (!csrfToken) return;
    setBusy(true);
    setError(null);
    testOidcDiscovery(csrfToken, draft.issuer.trim() || undefined)
      .then(setTestResult)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to test discovery.');
      })
      .finally(() => setBusy(false));
  };

  const copy = (): void => {
    void copyText(config.redirectUri).then((outcome) => setCopied(outcome === 'copied'));
  };

  return (
    <OidcForm
      config={config}
      draft={draft}
      busy={busy}
      canSave={csrfToken !== null}
      changed={changed}
      error={error}
      saved={saved}
      copied={copied}
      testResult={testResult}
      onChange={(next) => {
        setSaved(false);
        setDraft(next);
      }}
      onSave={save}
      onTest={test}
      onCopy={copy}
    />
  );
}
