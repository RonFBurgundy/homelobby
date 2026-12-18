import { useEffect, useId, useMemo, useState } from 'react';
import {
  TrackseerrAccountDataSchema,
  type CreateTrackseerrNotificationChannel,
  type TestTrackseerrNotificationChannel,
  type TrackseerrNotificationChannelItem,
  type TrackseerrNotificationPrefItem,
} from '@homelobby/shared';
import { Bell, Plus, Send, Trash2 } from 'lucide-react';
import { runPanelAction, useMounted } from '../../../account/panelActions';
import { parsePanelData, type AccountPanelProps } from '../../../account/panels';
import {
  createTrackseerrNotificationChannel,
  deleteTrackseerrNotificationChannel,
  fetchTrackseerrNotificationChannels,
  fetchTrackseerrNotificationPrefs,
  testTrackseerrNotificationChannel,
  updateTrackseerrNotificationPrefs,
} from '../../../services/accountApi';

// Channel types that are configured with a single URL; TrackSeerr's other types need extra fields.
const CHANNEL_TYPES = ['discord', 'webhook'] as const;
type ChannelType = (typeof CHANNEL_TYPES)[number];

function isChannelType(value: string): value is ChannelType {
  return CHANNEL_TYPES.some((t) => t === value);
}

export interface TrackseerrNotificationsViewProps {
  /** False until the first fetch has settled. */
  readonly loaded: boolean;
  readonly requiresUserAuth: boolean;
  readonly prefs: readonly TrackseerrNotificationPrefItem[];
  readonly channels: readonly TrackseerrNotificationChannelItem[];
  readonly saving: boolean;
  readonly onSavePrefs: (prefs: TrackseerrNotificationPrefItem[]) => Promise<boolean>;
  readonly onAddChannel: (payload: CreateTrackseerrNotificationChannel) => Promise<boolean>;
  readonly onRemoveChannel: (id: string) => Promise<boolean>;
  readonly onTestChannel: (payload: TestTrackseerrNotificationChannel) => Promise<unknown>;
}

/** Event preferences and delivery channels for one user's TrackSeerr account. */
export function TrackseerrNotificationsView({
  loaded,
  requiresUserAuth,
  prefs,
  channels,
  saving,
  onSavePrefs,
  onAddChannel,
  onRemoveChannel,
  onTestChannel,
}: TrackseerrNotificationsViewProps): JSX.Element {
  const formId = useId();
  const [prefsDraft, setPrefsDraft] = useState<TrackseerrNotificationPrefItem[]>([...prefs]);
  const [channelName, setChannelName] = useState('');
  const [channelType, setChannelType] = useState<ChannelType>('discord');
  const [channelUrl, setChannelUrl] = useState('');

  useEffect(() => {
    setPrefsDraft([...prefs]);
  }, [prefs]);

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
    <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
      <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        <Bell className="h-4 w-4 text-amber" aria-hidden="true" />
        Music (TrackSeerr)
      </h2>

      {requiresUserAuth ? (
        <div className="rounded-[4px] border border-amber/40 bg-amber/10 p-3 text-xs text-amber">
          Per-user TrackSeerr notification settings require a non-admin Plex gateway user.
        </div>
      ) : !loaded ? (
        <p className="text-xs text-ink-muted">Loading music notification settings...</p>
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
                  onClick={() => void onSavePrefs(prefsDraft)}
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

            {channels.length > 0 && (
              <ul className="space-y-1.5">
                {channels.map((ch) => (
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
  );
}

export interface TrackseerrNotificationFetchers {
  readonly prefs: typeof fetchTrackseerrNotificationPrefs;
  readonly channels: typeof fetchTrackseerrNotificationChannels;
}

export interface TrackseerrNotificationSettings {
  readonly prefs: TrackseerrNotificationPrefItem[];
  readonly channels: TrackseerrNotificationChannelItem[];
  /** Either endpoint said the user needs a non-admin gateway account. */
  readonly requiresUserAuth: boolean;
}

/** Fetches both lists side by side; one failing leaves the other (and logs the failure). */
export async function loadTrackseerrNotificationSettings(
  fetchers: TrackseerrNotificationFetchers = {
    prefs: fetchTrackseerrNotificationPrefs,
    channels: fetchTrackseerrNotificationChannels,
  },
  warn: (message: string, error: unknown) => void = (message, error) => console.warn(message, error),
): Promise<TrackseerrNotificationSettings> {
  const [prefsRes, channelsRes] = await Promise.allSettled([fetchers.prefs(), fetchers.channels()]);
  if (prefsRes.status === 'rejected') warn('TrackSeerr notification preferences unavailable', prefsRes.reason);
  if (channelsRes.status === 'rejected') warn('TrackSeerr notification channels unavailable', channelsRes.reason);
  return {
    prefs: prefsRes.status === 'fulfilled' ? prefsRes.value.items : [],
    channels: channelsRes.status === 'fulfilled' ? channelsRes.value.items : [],
    requiresUserAuth:
      (prefsRes.status === 'fulfilled' && prefsRes.value.requiresUserAuth === true) ||
      (channelsRes.status === 'fulfilled' && channelsRes.value.requiresUserAuth === true),
  };
}

export const TRACKSEERR_NOTIFICATIONS_PANEL_ID = 'trackseerr.notifications';

/** Owns TrackSeerr's notification preferences and channels; fetched when the panel mounts. */
export function TrackseerrNotificationsPanel({ data, csrfToken, notify }: AccountPanelProps): JSX.Element | null {
  const parsed = useMemo(
    () => parsePanelData(TRACKSEERR_NOTIFICATIONS_PANEL_ID, TrackseerrAccountDataSchema, data),
    [data],
  );
  const [loaded, setLoaded] = useState(false);
  const [prefs, setPrefs] = useState<TrackseerrNotificationPrefItem[]>([]);
  const [channels, setChannels] = useState<TrackseerrNotificationChannelItem[]>([]);
  const [fetchedRequiresAuth, setFetchedRequiresAuth] = useState(false);
  const [saving, setSaving] = useState(false);
  const isMounted = useMounted();

  useEffect(() => {
    let cancelled = false;
    void loadTrackseerrNotificationSettings().then((settings) => {
      if (cancelled) return;
      setPrefs(settings.prefs);
      setChannels(settings.channels);
      setFetchedRequiresAuth(settings.requiresUserAuth);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!parsed) return null;

  const savePrefs = async (next: TrackseerrNotificationPrefItem[]): Promise<boolean> => {
    const updated = await runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: (token) => updateTrackseerrNotificationPrefs(next, token),
      done: () => ({ kind: 'success', message: 'Music notification preferences saved.' }),
      failure: 'Failed to save music notification preferences.',
    });
    if (updated === null) return false;
    if (isMounted()) setPrefs(updated);
    return true;
  };

  const addChannel = async (payload: CreateTrackseerrNotificationChannel): Promise<boolean> => {
    const created = await runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: (token) => createTrackseerrNotificationChannel(payload, token),
      done: () => ({ kind: 'success', message: 'Notification channel added.' }),
      failure: 'Failed to add notification channel.',
    });
    if (created === null) return false;
    if (isMounted()) setChannels((prev) => [...prev, created]);
    return true;
  };

  const removeChannel = async (id: string): Promise<boolean> => {
    const removed = await runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: async (token) => {
        await deleteTrackseerrNotificationChannel(id, token);
        return true;
      },
      done: () => ({ kind: 'success', message: 'Notification channel removed.' }),
      failure: 'Failed to remove notification channel.',
    });
    if (removed === null) return false;
    if (isMounted()) setChannels((prev) => prev.filter((item) => item.id !== id));
    return true;
  };

  const testChannel = (payload: TestTrackseerrNotificationChannel): Promise<unknown> =>
    runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: (token) => testTrackseerrNotificationChannel(payload, token),
      done: (result) =>
        result.ok
          ? { kind: 'success', message: result.message ?? 'Test notification sent.' }
          : { kind: 'error', message: result.message ?? 'Test notification failed.' },
      failure: 'Failed to test notification channel.',
    });

  return (
    <TrackseerrNotificationsView
      loaded={loaded}
      requiresUserAuth={parsed.requiresUserAuth || fetchedRequiresAuth}
      prefs={prefs}
      channels={channels}
      saving={saving}
      onSavePrefs={savePrefs}
      onAddChannel={addChannel}
      onRemoveChannel={removeChannel}
      onTestChannel={testChannel}
    />
  );
}
