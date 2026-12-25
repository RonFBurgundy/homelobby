import { useCallback, useEffect, useId, useState } from 'react';
import type { AppriseSettingsResponse, AppriseTagOption } from '@homelobby/shared';
import { Radio } from 'lucide-react';
import { fetchAppriseSettings, updateAppriseTags } from '../../../services';
import { toggleAppriseTag } from './appriseTags';
import { SettingsCard, ToggleRow, useToast } from '../../ui';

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
          <li key={option.tag}>
            <ToggleRow
              id={id}
              label={
                <>
                  {option.tag}
                  {option.adminOnly ? <span className="ml-2 text-ink-muted">(admins only)</span> : null}
                </>
              }
              checked={selected.includes(option.tag)}
              disabled={disabled}
              onChange={(checked) => onToggle(option.tag, checked)}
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
  const toast = useToast();
  const [settings, setSettings] = useState<AppriseSettingsResponse | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchAppriseSettings()
      .then((res) => {
        if (active) setSettings(res);
      })
      .catch((err: unknown) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Failed to load Apprise settings');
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
      updateAppriseTags(next, csrfToken)
        .then((res) => setSettings(res))
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : 'Failed to save Apprise tags');
        })
        .finally(() => setSaving(false));
    },
    [csrfToken, settings, toast],
  );

  if (loadError) {
    return (
      <SettingsCard icon={<Radio className="h-4 w-4 text-amber" aria-hidden="true" />} title="Apprise destinations">
        <p role="alert" className="text-xs text-status-error">
          {loadError}
        </p>
      </SettingsCard>
    );
  }

  if (!settings) {
    return (
      <SettingsCard icon={<Radio className="h-4 w-4 text-amber" aria-hidden="true" />} title="Apprise destinations">
        <div role="status" aria-label="Loading Apprise destinations" className="min-h-[8rem] space-y-2">
          <div className="h-4 w-2/3 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
        </div>
      </SettingsCard>
    );
  }

  if (!settings.available || settings.tags.length === 0) return null;
  return (
    <SettingsCard icon={<Radio className="h-4 w-4 text-amber" aria-hidden="true" />} title="Apprise destinations">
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
    </SettingsCard>
  );
}
