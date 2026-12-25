import { useCallback, useEffect, useState } from 'react';
import type { LocalNotificationChannelItem, LocalNotificationSourceItem } from '@homelobby/shared';
import { Bell, Mail } from 'lucide-react';
import { fetchLocalNotificationSources, updateUserPreferences } from '../../../services';
import { SettingsCard, useToast } from '../../ui';
import { ChannelToggles } from './ChannelToggles';
import { applyChannelToggle, channelPrefPatch, resolveChannels } from './channelToggles';

export function applyEmailToggle(
  sources: readonly LocalNotificationSourceItem[],
  source: string,
  enabled: boolean,
): LocalNotificationSourceItem[] {
  return applyChannelToggle(sources, source, 'email', enabled);
}

export interface EmailSourceTogglesProps {
  readonly sources: readonly LocalNotificationSourceItem[];
  readonly emailAvailable: boolean;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onToggle: (source: string, enabled: boolean) => void;
}

/** Email-only view of the generic toggles; kept for callers that only know about email. */
export function EmailSourceToggles({
  sources,
  emailAvailable,
  disabled,
  error,
  onToggle,
}: EmailSourceTogglesProps): JSX.Element | null {
  const channels: LocalNotificationChannelItem[] = [
    { id: 'email', label: 'Email', available: emailAvailable, prefKey: 'notificationEmail' },
  ];
  return (
    <ChannelToggles
      heading="Email notifications"
      icon={<Mail className="h-4 w-4 text-amber" aria-hidden="true" />}
      sources={sources}
      channels={channels}
      disabled={disabled}
      error={error}
      onToggle={(source, _channel, enabled) => onToggle(source, enabled)}
    />
  );
}

export interface EmailNotificationsSectionProps {
  readonly csrfToken: string | null;
}

/** Per-source toggles with one switch per delivery channel the server reports. */
export function EmailNotificationsSection({
  csrfToken,
}: EmailNotificationsSectionProps): JSX.Element | null {
  const toast = useToast();
  const [sources, setSources] = useState<LocalNotificationSourceItem[]>([]);
  const [channels, setChannels] = useState<LocalNotificationChannelItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchLocalNotificationSources()
      .then((res) => {
        if (!active) return;
        setSources(res.sources);
        setChannels(resolveChannels(res));
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load notification settings');
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleToggle = useCallback(
    (source: string, channel: LocalNotificationChannelItem, enabled: boolean): void => {
      if (!csrfToken) return;
      const previous = sources;
      setSources(applyChannelToggle(previous, source, channel.id, enabled));
      setSaving(true);
      updateUserPreferences(channelPrefPatch(channel.prefKey, source, enabled), csrfToken)
        .catch((err: unknown) => {
          setSources(previous);
          toast.error(err instanceof Error ? err.message : `Failed to save ${channel.label} setting`);
        })
        .finally(() => setSaving(false));
    },
    [csrfToken, sources, toast],
  );

  if (!loaded) {
    return (
      <SettingsCard
        icon={<Bell className="h-4 w-4 text-amber" aria-hidden="true" />}
        title="Notification channels"
      >
        <div role="status" aria-label="Loading notification channels" className="min-h-[10rem] space-y-2">
          <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
        </div>
      </SettingsCard>
    );
  }

  if (loadError) {
    return (
      <SettingsCard
        icon={<Bell className="h-4 w-4 text-amber" aria-hidden="true" />}
        title="Notification channels"
      >
        <p role="alert" className="text-xs text-status-error">
          {loadError}
        </p>
      </SettingsCard>
    );
  }

  return (
    <ChannelToggles
      heading="Notification channels"
      icon={<Bell className="h-4 w-4 text-amber" aria-hidden="true" />}
      sources={sources}
      channels={channels}
      disabled={saving || !csrfToken}
      error={null}
      onToggle={handleToggle}
    />
  );
}
