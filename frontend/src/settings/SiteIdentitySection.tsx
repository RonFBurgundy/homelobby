import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { AdminGeneralSettings } from '@homelobby/shared';
import { discoverFeatureIds, getDefaultDiscoverRegistry } from '../discover';
import { fetchGeneralSettings, updateGeneralSettings } from '../services/generalSettingsApi';
import { visibleNavItems } from '../pages/visibility';
import { getDefaultPageRegistry } from '../pages/registry';
import {
  buildGeneralPatch,
  draftFromSettings,
  isGeneralChanged,
  isGeneralValid,
  landingOptions,
  showsServerDefault,
  validateName,
  withNameText,
  withServerDefault,
  type GeneralDraft,
  type LandingOption,
} from './generalFormState';

const CONTROL_CLASS =
  'h-11 w-full rounded-[3px] border border-line bg-elevated px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

export interface SiteIdentityFormProps {
  readonly settings: AdminGeneralSettings;
  readonly draft: GeneralDraft;
  readonly options: readonly LandingOption[];
  readonly saving: boolean;
  readonly saved: boolean;
  readonly error: string | null;
  readonly canSave: boolean;
  readonly onChange: (next: GeneralDraft) => void;
  readonly onSave: () => void;
}

/** Pure presentation of the Site identity card; no fetching. */
export function SiteIdentityForm({
  settings,
  draft,
  options,
  saving,
  saved,
  error,
  canSave,
  onChange,
  onSave,
}: SiteIdentityFormProps): JSX.Element {
  const nameError = validateName(draft);
  const blank = draft.nameText.trim() === '';
  const changed = isGeneralChanged(draft, settings);
  const valid = isGeneralValid(draft);
  return (
    <section
      aria-labelledby="general-title"
      className="space-y-4 rounded-[4px] border border-line-subtle bg-card p-3"
    >
      <h3 id="general-title" className="text-sm font-semibold text-ink">
        Site identity
      </h3>
      <div className="space-y-1">
        <label htmlFor="general-app-name" className="text-xs text-ink-secondary">
          App name
        </label>
        <input
          id="general-app-name"
          name="general-app-name"
          type="text"
          autoComplete="off"
          value={draft.nameText}
          disabled={saving}
          aria-invalid={nameError && !blank ? 'true' : undefined}
          aria-describedby={`general-app-name-hint${nameError ? ' general-app-name-error' : ''}`}
          onChange={(event) => onChange(withNameText(draft, event.target.value))}
          className={CONTROL_CLASS}
        />
        {nameError ? (
          <p
            id="general-app-name-error"
            className={`text-micro ${blank ? 'text-ink-secondary' : 'text-status-error'}`}
          >
            {nameError}
          </p>
        ) : null}
        <p id="general-app-name-hint" className="text-micro text-ink-secondary">
          The name under an installed app icon does not change.
        </p>
        {showsServerDefault(draft, settings) ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => onChange(withServerDefault(draft, settings))}
            className="tape-deck-btn inline-flex h-11 items-center px-3 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {`Use server default (${settings.appName.fallback})`}
          </button>
        ) : null}
      </div>
      <div className="space-y-1">
        <label htmlFor="general-landing" className="text-xs text-ink-secondary">
          Opening page
        </label>
        <select
          id="general-landing"
          name="general-landing"
          value={draft.landing}
          disabled={saving}
          aria-describedby="general-landing-hint"
          onChange={(event) => onChange({ ...draft, landing: event.target.value })}
          className={CONTROL_CLASS}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <p id="general-landing-hint" className="text-micro text-ink-secondary">
          Used when someone opens the app without a link to a specific page. People who cannot see this page get the
          automatic one.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={!changed || !valid || saving || !canSave}
          className="tape-deck-btn inline-flex h-11 w-full items-center justify-center px-4 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
        {saved ? (
          <span role="status" className="text-xs text-status-success">
            Saved
          </span>
        ) : null}
      </div>
      {error ? (
        <div
          role="alert"
          className="break-words rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
        >
          {error}
        </div>
      ) : null}
    </section>
  );
}

export interface SiteIdentitySectionProps {
  readonly csrfToken: string | null;
  readonly availableFeatures: ReadonlySet<string>;
  /** Tell the app to reload the public app info so the header and tab title update at once. */
  readonly onAppInfoChanged: () => void;
}

/** Admin editor for the app name and the page the app opens on. */
export function SiteIdentitySection({
  csrfToken,
  availableFeatures,
  onAppInfoChanged,
}: SiteIdentitySectionProps): JSX.Element {
  const [settings, setSettings] = useState<AdminGeneralSettings | null>(null);
  const [draft, setDraft] = useState<GeneralDraft | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [saved, setSaved] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    setLoadError(null);
    fetchGeneralSettings()
      .then((next) => {
        if (!mountedRef.current) return;
        setSettings(next);
        setDraft(draftFromSettings(next));
      })
      .catch((err: unknown) => {
        console.error('Unable to load site identity settings', err);
        if (mountedRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load site identity settings.');
        }
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const change = useCallback((next: GeneralDraft): void => {
    setDraft(next);
    setSaved(false);
    setError(null);
  }, []);

  const save = useCallback((): void => {
    if (!csrfToken || !settings || !draft || inFlightRef.current) return;
    if (!isGeneralValid(draft)) return;
    const patch = buildGeneralPatch(draft, settings);
    if (!patch) return;
    inFlightRef.current = true;
    setSaving(true);
    setSaved(false);
    setError(null);
    updateGeneralSettings(patch, csrfToken)
      .then((next) => {
        inFlightRef.current = false;
        if (!mountedRef.current) return;
        setSettings(next);
        setDraft(draftFromSettings(next));
        setSaving(false);
        setSaved(true);
        onAppInfoChanged();
      })
      .catch((err: unknown) => {
        inFlightRef.current = false;
        console.error('Unable to save site identity settings', err);
        if (!mountedRef.current) return;
        const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
        setSaving(false);
        setError(`Could not save those settings.${reason}`);
      });
  }, [csrfToken, settings, draft, onAppInfoChanged]);

  if (settings === null || draft === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
      >
        <span className="min-w-0 break-words">{loadError}</span>
        <button
          type="button"
          onClick={load}
          className="tape-deck-btn inline-flex h-11 items-center gap-1.5 px-3 text-micro text-ink-secondary"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    ) : (
      <div className="flex items-center gap-2 py-6 text-xs text-ink-secondary">
        <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
        Loading site identity...
      </div>
    );
  }

  // Read at render time: the page registry imports Settings, so it must not load with this module.
  const pages = getDefaultPageRegistry().list();
  const visible = visibleNavItems(
    pages,
    availableFeatures,
    discoverFeatureIds(getDefaultDiscoverRegistry()),
    'user',
  );
  const options = landingOptions(visible, settings.landingPage, pages);

  return (
    <SiteIdentityForm
      settings={settings}
      draft={draft}
      options={options}
      saving={saving}
      saved={saved}
      error={error}
      canSave={csrfToken !== null}
      onChange={change}
      onSave={save}
    />
  );
}
