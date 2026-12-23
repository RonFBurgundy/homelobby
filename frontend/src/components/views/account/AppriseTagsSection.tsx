import { useCallback, useEffect, useId, useState } from 'react';
import type { AppriseSettingsResponse, AppriseTagOption } from '@homelobby/shared';
import { Radio } from 'lucide-react';
import { fetchAppriseSettings, updateAppriseTags } from '../../../services';
import { toggleAppriseTag } from './appriseTags';

export interface AppriseTagListProps {
  readonly tags: readonly AppriseTagOption[];
  readonly selected: readonly string[];
  readonly disabled: boolean;
  readonly onToggle: (tag: string, checked: boolean) => void;
}

/** Presentational list. Users only ever see tag names the admin chose, never an address. */
export function AppriseTagList({ tags, selected, disabled, onToggle }: AppriseTagListProps): JSX.Element {
  const baseId = useId();
  return (
    <ul className="space-y-1.5">
      {tags.map((option) => {
        const id = `${baseId}-${option.tag}`;
        return (
          <li
            key={option.tag}
            className="flex items-center justify-between gap-3 rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs"
          >
            <label htmlFor={id} className="min-w-0 flex-1 text-white">
              {option.tag}
              {option.adminOnly ? <span className="ml-2 text-ink-muted">(admins only)</span> : null}
            </label>
            <input
              id={id}
              type="checkbox"
              checked={selected.includes(option.tag)}
              disabled={disabled}
              onChange={(event) => onToggle(option.tag, event.target.checked)}
              className="h-4 w-4 accent-amber"
            />
          </li>
        );
      })}
    </ul>
  );
}

export interface AppriseTagsSectionProps {
  readonly csrfToken: string | null;
}

/** Choose which of the admin's Apprise tags receive your notifications. Hidden when Apprise is off. */
export function AppriseTagsSection({ csrfToken }: AppriseTagsSectionProps): JSX.Element | null {
  const [settings, setSettings] = useState<AppriseSettingsResponse | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchAppriseSettings()
      .then((res) => {
        if (active) setSettings(res);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load Apprise settings');
      });
    return () => {
      active = false;
    };
  }, []);

  const handleToggle = useCallback(
    (tag: string, checked: boolean): void => {
      if (!csrfToken || !settings) return;
      const next = toggleAppriseTag(settings.selected, tag, checked);
      setSaving(true);
      setError(null);
      updateAppriseTags(next, csrfToken)
        .then((res) => setSettings(res))
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Failed to save Apprise tags');
        })
        .finally(() => setSaving(false));
    },
    [csrfToken, settings],
  );

  if (!settings?.available || settings.tags.length === 0) return null;
  return (
    <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
      <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        <Radio className="h-4 w-4 text-amber" aria-hidden="true" />
        Apprise destinations
      </h2>
      <p className="mb-3 text-xs text-ink-muted">
        Pick where Apprise sends your notifications. Turn the Apprise switch on for a notification type in
        Notification channels above.
      </p>
      <AppriseTagList
        tags={settings.tags}
        selected={settings.selected}
        disabled={saving || !csrfToken}
        onToggle={handleToggle}
      />
      {error ? (
        <p role="alert" className="mt-3 text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
