import { useEffect, useId, useState } from 'react';
import type {
  CreateTrackseerrNotificationChannel,
  SeerrUserNotificationSettings,
  TestTrackseerrNotificationChannel,
  TrackseerrNotificationChannelItem,
  TrackseerrNotificationPrefItem,
} from '@homelobby/shared';
import { EmailNotificationsSection } from './EmailNotificationsSection';
import { WebhooksSection } from './WebhooksSection';
import { Bell, CheckCircle2, Plus, Send, Trash2 } from 'lucide-react';

export interface NotificationsTabProps {
  readonly seerrConfigured: boolean;
  readonly seerrNotifications: SeerrUserNotificationSettings | null;
  readonly trackseerrConfigured: boolean;
  readonly trackseerrRequiresAuth: boolean;
  readonly notificationPrefs: TrackseerrNotificationPrefItem[];
  readonly notificationPrefsRequiresAuth: boolean;
  readonly notificationChannels: TrackseerrNotificationChannelItem[];
  readonly notificationChannelsRequiresAuth: boolean;
  readonly saving: boolean;
  readonly csrfToken: string | null;
  readonly onSaveSeerr: (patch: Partial<SeerrUserNotificationSettings>) => Promise<boolean>;
  readonly onSaveTrackseerrPrefs: (prefs: TrackseerrNotificationPrefItem[]) => Promise<boolean>;
  readonly onAddChannel: (payload: CreateTrackseerrNotificationChannel) => Promise<boolean>;
  readonly onRemoveChannel: (id: string) => Promise<boolean>;
  readonly onTestChannel: (
    payload: TestTrackseerrNotificationChannel,
  ) => Promise<{ ok: boolean; message?: string } | null>;
}

// Channel types that are configured with a single URL; TrackSeerr's other types need extra fields.
const CHANNEL_TYPES = ['discord', 'webhook'] as const;
type ChannelType = (typeof CHANNEL_TYPES)[number];

function isChannelType(value: string): value is ChannelType {
  return CHANNEL_TYPES.some((t) => t === value);
}

export function NotificationsTab({
  seerrConfigured,
  seerrNotifications,
  trackseerrConfigured,
  trackseerrRequiresAuth,
  notificationPrefs,
  notificationPrefsRequiresAuth,
  notificationChannels,
  notificationChannelsRequiresAuth,
  saving,
  csrfToken,
  onSaveSeerr,
  onSaveTrackseerrPrefs,
  onAddChannel,
  onRemoveChannel,
  onTestChannel,
}: NotificationsTabProps): JSX.Element {
  const formId = useId();
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [discordEnabled, setDiscordEnabled] = useState(false);
  const [discordIds, setDiscordIds] = useState('');
  const [telegramEnabled, setTelegramEnabled] = useState(false);
  const [webPushEnabled, setWebPushEnabled] = useState(false);

  const [prefsDraft, setPrefsDraft] = useState<TrackseerrNotificationPrefItem[]>([]);

  const [channelName, setChannelName] = useState('');
  const [channelType, setChannelType] = useState<ChannelType>('discord');
  const [channelUrl, setChannelUrl] = useState('');

  useEffect(() => {
    if (seerrNotifications) {
      setEmailEnabled(seerrNotifications.emailEnabled);
      setDiscordEnabled(seerrNotifications.discordEnabled);
      setDiscordIds(seerrNotifications.discordIds ?? '');
      setTelegramEnabled(seerrNotifications.telegramEnabled);
      setWebPushEnabled(seerrNotifications.webPushEnabled);
    }
  }, [seerrNotifications]);

  useEffect(() => {
    setPrefsDraft(notificationPrefs);
  }, [notificationPrefs]);

  const requiresUserAuth =
    trackseerrRequiresAuth || notificationPrefsRequiresAuth || notificationChannelsRequiresAuth;

  const handleSaveSeerr = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    await onSaveSeerr({
      emailEnabled,
      discordEnabled,
      discordIds: discordIds.trim().length > 0 ? discordIds.trim() : null,
      telegramEnabled,
      webPushEnabled,
    });
  };

  const togglePref = (event: string, field: 'inApp' | 'external'): void => {
    setPrefsDraft((prev) =>
      prev.map((item) => (item.event === event ? { ...item, [field]: !item[field] } : item)),
    );
  };

  const handleAddChannel = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!channelName.trim() || !channelUrl.trim()) return;
    const ok = await onAddChannel({
      name: channelName.trim(),
      type: channelType,
      config: { webhook_url: channelUrl.trim() },
    });
    if (ok) {
      setChannelName('');
      setChannelUrl('');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <EmailNotificationsSection csrfToken={csrfToken} />
      <WebhooksSection csrfToken={csrfToken} />
      {seerrConfigured && (
        <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
          <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            <Bell className="h-4 w-4 text-amber" aria-hidden="true" />
            Movies &amp; TV (Seerr)
          </h2>

          {!seerrNotifications ? (
            <p className="text-xs text-ink-muted">
              Seerr notification settings are unavailable for your account.
            </p>
          ) : (
            <form onSubmit={(e) => void handleSaveSeerr(e)} className="space-y-3">
              <label
                htmlFor={`${formId}-seerr-email`}
                className="flex items-center justify-between rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs text-white"
              >
                <span>Email Notifications</span>
                <input
                  id={`${formId}-seerr-email`}
                  name="seerrEmailEnabled"
                  type="checkbox"
                  checked={emailEnabled}
                  onChange={(e) => setEmailEnabled(e.target.checked)}
                  className="h-4 w-4 accent-amber"
                />
              </label>

              <div className="space-y-2 rounded-[3px] border border-line-subtle bg-card px-3 py-2">
                <label
                  htmlFor={`${formId}-seerr-discord`}
                  className="flex items-center justify-between text-xs text-white"
                >
                  <span>Discord Notifications</span>
                  <input
                    id={`${formId}-seerr-discord`}
                    name="seerrDiscordEnabled"
                    type="checkbox"
                    checked={discordEnabled}
                    onChange={(e) => setDiscordEnabled(e.target.checked)}
                    className="h-4 w-4 accent-amber"
                  />
                </label>
                {discordEnabled && (
                  <div>
                    <label
                      htmlFor={`${formId}-seerr-discord-id`}
                      className="mb-1 block text-[11px] text-ink-secondary"
                    >
                      Discord User ID
                    </label>
                    <input
                      id={`${formId}-seerr-discord-id`}
                      name="seerrDiscordIds"
                      type="text"
                      value={discordIds}
                      onChange={(e) => setDiscordIds(e.target.value)}
                      placeholder="e.g. 123456789012345678"
                      className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <label
                htmlFor={`${formId}-seerr-telegram`}
                className="flex items-center justify-between rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs text-white"
              >
                <span>Telegram Notifications</span>
                <input
                  id={`${formId}-seerr-telegram`}
                  name="seerrTelegramEnabled"
                  type="checkbox"
                  checked={telegramEnabled}
                  onChange={(e) => setTelegramEnabled(e.target.checked)}
                  className="h-4 w-4 accent-amber"
                />
              </label>

              <label
                htmlFor={`${formId}-seerr-webpush`}
                className="flex items-center justify-between rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs text-white"
              >
                <span>Web Push Notifications</span>
                <input
                  id={`${formId}-seerr-webpush`}
                  name="seerrWebPushEnabled"
                  type="checkbox"
                  checked={webPushEnabled}
                  onChange={(e) => setWebPushEnabled(e.target.checked)}
                  className="h-4 w-4 accent-amber"
                />
              </label>

              <button
                type="submit"
                disabled={saving}
                className="tape-deck-btn inline-flex items-center gap-2 px-4 py-2 text-xs text-white disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                Save Seerr Notifications
              </button>
            </form>
          )}
        </section>
      )}

      {trackseerrConfigured && (
        <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
          <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            <Bell className="h-4 w-4 text-amber" aria-hidden="true" />
            Music (TrackSeerr)
          </h2>

          {requiresUserAuth ? (
            <div className="rounded-[4px] border border-amber/40 bg-amber/10 p-3 text-xs text-amber">
              Per-user TrackSeerr notification settings require a non-admin Plex gateway user.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                    Event Preferences
                  </h3>
                  {prefsDraft.length > 0 && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void onSaveTrackseerrPrefs(prefsDraft)}
                      className="tape-deck-btn px-3 py-1 text-[11px] text-white disabled:opacity-50"
                    >
                      Save Prefs
                    </button>
                  )}
                </div>

                {prefsDraft.length === 0 ? (
                  <p className="text-xs text-ink-muted">No configurable TrackSeerr events found.</p>
                ) : (
                  <div className="divide-y divide-line-subtle rounded-[3px] border border-line-subtle bg-card">
                    {prefsDraft.map((pref) => (
                      <div
                        key={pref.event}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <span className="truncate font-medium text-white">{pref.event}</span>
                        <div className="flex items-center gap-4">
                          <label
                            htmlFor={`${formId}-pref-${pref.event}-inapp`}
                            className="flex items-center gap-1.5 text-ink-secondary"
                          >
                            <input
                              id={`${formId}-pref-${pref.event}-inapp`}
                              name={`pref_${pref.event}_inApp`}
                              type="checkbox"
                              checked={pref.inApp}
                              onChange={() => togglePref(pref.event, 'inApp')}
                              className="h-3.5 w-3.5 accent-amber"
                            />
                            In-App
                          </label>
                          <label
                            htmlFor={`${formId}-pref-${pref.event}-ext`}
                            className="flex items-center gap-1.5 text-ink-secondary"
                          >
                            <input
                              id={`${formId}-pref-${pref.event}-ext`}
                              name={`pref_${pref.event}_external`}
                              type="checkbox"
                              checked={pref.external}
                              onChange={() => togglePref(pref.event, 'external')}
                              className="h-3.5 w-3.5 accent-amber"
                            />
                            External
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-line-subtle pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                  Delivery Channels
                </h3>

                {notificationChannels.length > 0 && (
                  <ul className="space-y-1.5">
                    {notificationChannels.map((ch) => (
                      <li
                        key={ch.id}
                        className="flex items-center justify-between rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-white">{ch.name}</span>
                          <span className="ml-2 rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 text-[10px] uppercase text-ink-secondary">
                            {ch.type}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void onRemoveChannel(ch.id)}
                          aria-label={`Delete ${ch.name}`}
                          className="rounded-[3px] p-1 text-ink-secondary hover:bg-card-hover hover:text-status-error disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <form onSubmit={(e) => void handleAddChannel(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div>
                    <label htmlFor={`${formId}-ch-name`} className="sr-only">
                      Channel Name
                    </label>
                    <input
                      id={`${formId}-ch-name`}
                      name="channelName"
                      type="text"
                      required
                      value={channelName}
                      onChange={(e) => setChannelName(e.target.value)}
                      placeholder="Channel name"
                      className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor={`${formId}-ch-type`} className="sr-only">
                      Channel Type
                    </label>
                    <select
                      id={`${formId}-ch-type`}
                      name="channelType"
                      value={channelType}
                      onChange={(e) => {
                        if (isChannelType(e.target.value)) setChannelType(e.target.value);
                      }}
                      className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
                    >
                      {CHANNEL_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`${formId}-ch-url`} className="sr-only">
                      Webhook or Endpoint URL
                    </label>
                    <input
                      id={`${formId}-ch-url`}
                      name="channelUrl"
                      type="url"
                      required
                      value={channelUrl}
                      onChange={(e) => setChannelUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 sm:col-span-3">
                    <button
                      type="submit"
                      disabled={saving}
                      className="tape-deck-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-white disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                      Add Channel
                    </button>
                    <button
                      type="button"
                      disabled={saving || !channelUrl.trim()}
                      onClick={() =>
                        void onTestChannel({
                          type: channelType,
                          config: { webhook_url: channelUrl.trim() },
                        })
                      }
                      className="tape-deck-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-ink-secondary disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      Test Channel
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
