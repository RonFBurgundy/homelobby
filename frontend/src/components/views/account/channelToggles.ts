import type {
  LocalNotificationChannelItem,
  LocalNotificationSourceItem,
  LocalNotificationSourcesResponse,
  NotificationChannelPrefKey,
  UpdateUserPreferencesRequest,
} from '@homelobby/shared';

const EMAIL_FALLBACK: LocalNotificationChannelItem = {
  id: 'email',
  label: 'Email',
  available: false,
  prefKey: 'notificationEmail',
};

/** The channels to render: what the server reports, else the legacy email-only shape. */
export function resolveChannels(
  response: Pick<LocalNotificationSourcesResponse, 'channels' | 'emailAvailable'>,
): LocalNotificationChannelItem[] {
  if (response.channels.length > 0) return [...response.channels];
  return [{ ...EMAIL_FALLBACK, available: response.emailAvailable }];
}

/** Whether a source has the channel switched on, tolerating pre-channel payloads. */
export function isChannelEnabled(source: LocalNotificationSourceItem, channelId: string): boolean {
  const value = source.channels?.[channelId];
  if (value !== undefined) return value;
  return channelId === 'email' ? source.emailEnabled : false;
}

export function applyChannelToggle(
  sources: readonly LocalNotificationSourceItem[],
  source: string,
  channelId: string,
  enabled: boolean,
): LocalNotificationSourceItem[] {
  return sources.map((s) => {
    if (s.source !== source) return s;
    const next: LocalNotificationSourceItem = {
      ...s,
      channels: { ...(s.channels ?? {}), [channelId]: enabled },
    };
    return channelId === 'email' ? { ...next, emailEnabled: enabled } : next;
  });
}

/** The preferences PUT body that flips one source on one channel. */
export function channelPrefPatch(
  prefKey: NotificationChannelPrefKey,
  source: string,
  enabled: boolean,
): UpdateUserPreferencesRequest {
  return prefKey === 'notificationWebhook'
    ? { notificationWebhook: { [source]: enabled } }
    : { notificationEmail: { [source]: enabled } };
}

export function channelUnavailableNote(channel: LocalNotificationChannelItem): string {
  return channel.id === 'email'
    ? 'Email is not configured on this server, so these settings have no effect yet.'
    : `${channel.label} notifications are turned off on this server.`;
}
