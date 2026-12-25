import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { AdminGeneralSettings, UpdateGeneralSettings } from '@homelobby/shared';
import { fetchGeneralSettings, updateGeneralSettings } from '../services/generalSettingsApi';
import { ListRow, useToast } from '../components/ui';
import { FeatureSwitch } from './FeaturesSection';

export interface SignInSecurityFormProps {
  readonly settings: AdminGeneralSettings;
  readonly busyKey: keyof Pick<AdminGeneralSettings, 'requireAdminMfa' | 'trustProviderMfa'> | null;
  readonly canSave: boolean;
  readonly onChange: (patch: UpdateGeneralSettings) => void;
}

/** Pure presentation of the sign-in security switches; no fetching. */
export function SignInSecurityForm({ settings, busyKey, canSave, onChange }: SignInSecurityFormProps): JSX.Element {
  const busy = busyKey !== null;
  return (
    <section
      aria-labelledby="signin-security-title"
      className="space-y-3 rounded-card border border-line-subtle bg-card p-3"
    >
      <h3 id="signin-security-title" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-ink">
        <ShieldCheck className="h-4 w-4 text-amber" aria-hidden="true" />
        Authenticator codes
      </h3>
      <ul className="space-y-2" aria-labelledby="signin-security-title">
        <ListRow
          title={<span id="signin-security-require">Require authenticator codes for admins</span>}
          meta="Admins who have not set one up are asked to do so before they can use anything else."
          status={
            <FeatureSwitch
              labelId="signin-security-require"
              checked={settings.requireAdminMfa}
              disabled={busy || !canSave}
              busy={busyKey === 'requireAdminMfa'}
              onChange={(next) => onChange({ requireAdminMfa: next })}
            />
          }
        />
        <ListRow
          title={<span id="signin-security-trust">Trust the identity provider's own second step when it reports one</span>}
          meta="Others are asked for their authenticator code unless the provider says a second step happened."
          status={
            <FeatureSwitch
              labelId="signin-security-trust"
              checked={settings.trustProviderMfa}
              disabled={busy || !canSave}
              busy={busyKey === 'trustProviderMfa'}
              onChange={(next) => onChange({ trustProviderMfa: next })}
            />
          }
        />
      </ul>
    </section>
  );
}

export interface SignInSecuritySectionProps {
  readonly csrfToken: string | null;
}

export function SignInSecuritySection({ csrfToken }: SignInSecuritySectionProps): JSX.Element {
  const toast = useToast();
  const [settings, setSettings] = useState<AdminGeneralSettings | null>(null);
  const [busyKey, setBusyKey] = useState<SignInSecurityFormProps['busyKey']>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    fetchGeneralSettings()
      .then((loaded) => {
        if (mountedRef.current) setSettings(loaded);
      })
      .catch((err: unknown) => {
        console.error('Unable to load sign-in security settings', err);
        if (mountedRef.current) setLoadError(err instanceof Error ? err.message : 'Unable to load settings.');
      });
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const change = useCallback(
    (patch: UpdateGeneralSettings): void => {
      if (!csrfToken) return;
      const key = 'requireAdminMfa' in patch ? 'requireAdminMfa' : 'trustProviderMfa';
      setBusyKey(key);
      updateGeneralSettings(patch, csrfToken)
        .then((next) => {
          if (mountedRef.current) setSettings(next);
        })
        .catch((err: unknown) => {
          console.warn('Unable to save sign-in security settings', err instanceof Error ? { message: err.message } : { err });
          if (mountedRef.current) {
            toast.error(err instanceof Error ? err.message : 'Could not save.');
          }
        })
        .finally(() => {
          if (mountedRef.current) setBusyKey(null);
        });
    },
    [csrfToken, toast],
  );

  if (!settings) {
    return loadError ? (
      <div role="alert" className="rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error">
        {loadError}
      </div>
    ) : (
      <section
        aria-label="Loading authenticator code settings"
        className="animate-pulse space-y-3 rounded-card border border-line-subtle bg-card p-3"
      >
        <div className="h-4 w-44 rounded-ctl bg-elevated" />
        <div className="space-y-2">
          <div className="h-[4.25rem] w-full rounded-card bg-elevated" />
          <div className="h-[4.25rem] w-full rounded-card bg-elevated" />
        </div>
      </section>
    );
  }
  return (
    <SignInSecurityForm settings={settings} busyKey={busyKey} canSave={csrfToken !== null} onChange={change} />
  );
}
