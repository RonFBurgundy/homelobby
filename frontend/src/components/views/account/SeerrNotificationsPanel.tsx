import { useEffect, useId, useMemo, useState } from 'react';
import {
  SeerrAccountDataSchema,
  type SeerrUserNotificationSettings,
} from '@homelobby/shared';
import { Bell, CheckCircle2 } from 'lucide-react';
import { runPanelAction, useMounted } from '../../../account/panelActions';
import { parsePanelData, type AccountPanelProps } from '../../../account/panels';
import { updateSeerrNotifications } from '../../../services/accountApi';

export interface SeerrNotificationsFormProps {
  readonly notifications: SeerrUserNotificationSettings | null;
  readonly saving: boolean;
  readonly onSave: (patch: Partial<SeerrUserNotificationSettings>) => Promise<boolean>;
}

/** The notification toggles for one user's Seerr account; knows nothing about where the data lives. */
export function SeerrNotificationsForm({
  notifications,
  saving,
  onSave,
}: SeerrNotificationsFormProps): JSX.Element {
  const formId = useId();
  const [emailEnabled, setEmailEnabled] = useState(notifications?.emailEnabled ?? false);
  const [discordEnabled, setDiscordEnabled] = useState(notifications?.discordEnabled ?? false);
  const [discordIds, setDiscordIds] = useState(notifications?.discordIds ?? '');
  const [telegramEnabled, setTelegramEnabled] = useState(notifications?.telegramEnabled ?? false);
  const [webPushEnabled, setWebPushEnabled] = useState(notifications?.webPushEnabled ?? false);

  useEffect(() => {
    if (notifications) {
      setEmailEnabled(notifications.emailEnabled);
      setDiscordEnabled(notifications.discordEnabled);
      setDiscordIds(notifications.discordIds ?? '');
      setTelegramEnabled(notifications.telegramEnabled);
      setWebPushEnabled(notifications.webPushEnabled);
    }
  }, [notifications]);

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    await onSave({
      emailEnabled,
      discordEnabled,
      discordIds: discordIds.trim().length > 0 ? discordIds.trim() : null,
      telegramEnabled,
      webPushEnabled,
    });
  };

  return (
    <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
      <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        <Bell className="h-4 w-4 text-amber" aria-hidden="true" />
        Movies &amp; TV (Seerr)
      </h2>

      {!notifications ? (
        <p className="text-xs text-ink-muted">
          Seerr notification settings are unavailable for your account.
        </p>
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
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
  );
}

export const SEERR_NOTIFICATIONS_PANEL_ID = 'seerr.notifications';

/** Owns the Seerr notification settings: reads them from the summary payload and saves them itself. */
export function SeerrNotificationsPanel({ data, csrfToken, notify }: AccountPanelProps): JSX.Element | null {
  // Memoised on the payload: the effect below must not see a fresh object on every render.
  const parsed = useMemo(
    () => parsePanelData(SEERR_NOTIFICATIONS_PANEL_ID, SeerrAccountDataSchema, data),
    [data],
  );
  const [notifications, setNotifications] = useState<SeerrUserNotificationSettings | null>(
    parsed?.notifications ?? null,
  );
  const [saving, setSaving] = useState(false);
  const isMounted = useMounted();

  const incoming = parsed?.notifications ?? null;
  useEffect(() => {
    setNotifications(incoming);
  }, [incoming]);

  if (!parsed) return null;

  const save = async (patch: Partial<SeerrUserNotificationSettings>): Promise<boolean> => {
    const updated = await runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: (token) => updateSeerrNotifications(patch, token),
      done: () => ({ kind: 'success', message: 'Seerr notification settings saved.' }),
      failure: 'Failed to save Seerr notifications.',
    });
    if (updated === null) return false;
    if (isMounted()) setNotifications(updated);
    return true;
  };

  return <SeerrNotificationsForm notifications={notifications} saving={saving} onSave={save} />;
}
