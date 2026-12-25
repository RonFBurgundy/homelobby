import { useEffect, useId, useMemo, useState } from 'react';
import {
  SeerrAccountDataSchema,
  type SeerrUserNotificationSettings,
} from '@homelobby/shared';
import { Bell, CheckCircle2 } from 'lucide-react';
import { runPanelSave, useMounted } from '../../../account/panelActions';
import { parsePanelData, type AccountPanelProps } from '../../../account/panels';
import { updateSeerrNotifications } from '../../../services/accountApi';
import { SettingsCard, ToggleRow } from '../../ui';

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
    <SettingsCard icon={<Bell className="h-4 w-4 text-amber" aria-hidden="true" />} title={<>Movies &amp; TV (Seerr)</>}>

      {!notifications ? (
        <p className="text-xs text-ink-muted">
          Seerr notification settings are unavailable for your account.
        </p>
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <ToggleRow
            id={`${formId}-seerr-email`}
            name="seerrEmailEnabled"
            label="Email notifications"
            checked={emailEnabled}
            onChange={setEmailEnabled}
          />

          <div className="space-y-2 rounded-ctl border border-line-subtle bg-card px-3 py-2">
            <ToggleRow
              id={`${formId}-seerr-discord`}
              name="seerrDiscordEnabled"
              label="Discord notifications"
              variant="bare"
              checked={discordEnabled}
              onChange={setDiscordEnabled}
            />
            {discordEnabled && (
              <div>
                <label
                  htmlFor={`${formId}-seerr-discord-id`}
                  className="mb-1 block text-tiny text-ink-secondary"
                >
                  Discord user ID
                </label>
                <input
                  id={`${formId}-seerr-discord-id`}
                  name="seerrDiscordIds"
                  type="text"
                  value={discordIds}
                  onChange={(e) => setDiscordIds(e.target.value)}
                  placeholder="e.g. 123456789012345678"
                  className="w-full rounded-ctl border border-line bg-obsidian px-2.5 py-1.5 text-xs text-ink focus:border-amber focus:outline-none"
                />
              </div>
            )}
          </div>

          <ToggleRow
            id={`${formId}-seerr-telegram`}
            name="seerrTelegramEnabled"
            label="Telegram notifications"
            checked={telegramEnabled}
            onChange={setTelegramEnabled}
          />

          <ToggleRow
            id={`${formId}-seerr-webpush`}
            name="seerrWebPushEnabled"
            label="Web push notifications"
            checked={webPushEnabled}
            onChange={setWebPushEnabled}
          />

          <button
            type="submit"
            disabled={saving}
            className="tape-deck-btn inline-flex items-center gap-2 px-4 py-2 text-xs text-ink disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            Save Seerr notifications
          </button>
        </form>
      )}
    </SettingsCard>
  );
}

export const SEERR_NOTIFICATIONS_PANEL_ID = 'seerr.notifications';

/** Owns the Seerr notification settings: reads them from the summary payload and saves them itself. */
export function SeerrNotificationsPanel({
  data,
  csrfToken,
  notify,
  updateData,
}: AccountPanelProps): JSX.Element | null {
  // Memoised on the payload so the form's resync effect does not see a fresh object every render.
  const parsed = useMemo(
    () => parsePanelData(SEERR_NOTIFICATIONS_PANEL_ID, SeerrAccountDataSchema, data),
    [data],
  );
  const [saving, setSaving] = useState(false);
  const isMounted = useMounted();

  if (!parsed) return null;

  const save = async (patch: Partial<SeerrUserNotificationSettings>): Promise<boolean> => {
    return runPanelSave(
      {
        csrfToken,
        notify,
        setSaving,
        isMounted,
        run: (token) => updateSeerrNotifications(patch, token),
        done: () => ({ kind: 'success', message: 'Seerr notification settings saved.' }),
        failure: 'Failed to save Seerr notifications.',
      },
      (updated) => updateData({ ...parsed, notifications: updated }),
    );
  };

  return <SeerrNotificationsForm notifications={parsed.notifications} saving={saving} onSave={save} />;
}
