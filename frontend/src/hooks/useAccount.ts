import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AccountSummaryResponse,
  CreateEreaderDeviceRequest,
  CreateTrackseerrNotificationChannel,
  EreaderDevice,
  SeerrUserNotificationSettings,
  TestTrackseerrNotificationChannel,
  TrackseerrNotificationChannelItem,
  TrackseerrNotificationPrefItem,
  TrackseerrScrobbleConfigUpdate,
  UpdateTrackseerrConcertLocation,
} from '@homelobby/shared';
import {
  createEreaderDevice,
  createTrackseerrNotificationChannel,
  deleteEreaderDevice,
  deleteTrackseerrLocation,
  deleteTrackseerrNotificationChannel,
  fetchAccountSummary,
  fetchEreaderSettings,
  fetchTrackseerrNotificationChannels,
  fetchTrackseerrNotificationPrefs,
  testTrackseerrNotificationChannel,
  updateSeerrNotifications,
  updateTrackseerrLocation,
  updateTrackseerrNotificationPrefs,
  updateTrackseerrScrobbles,
} from '../services';

export interface UseAccountResult {
  readonly summary: AccountSummaryResponse | null;
  readonly notificationPrefs: TrackseerrNotificationPrefItem[];
  readonly notificationPrefsConfigured: boolean;
  readonly notificationPrefsRequiresAuth: boolean;
  readonly notificationChannels: TrackseerrNotificationChannelItem[];
  readonly notificationChannelsConfigured: boolean;
  readonly notificationChannelsRequiresAuth: boolean;
  readonly ereaderDevices: EreaderDevice[];
  readonly smtpConfigured: boolean;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly successMessage: string | null;
  readonly clearFeedback: () => void;
  readonly reload: () => Promise<void>;
  readonly saveSeerrNotifications: (patch: Partial<SeerrUserNotificationSettings>) => Promise<boolean>;
  readonly saveTrackseerrScrobbles: (patch: TrackseerrScrobbleConfigUpdate) => Promise<boolean>;
  readonly saveTrackseerrLocation: (loc: UpdateTrackseerrConcertLocation) => Promise<boolean>;
  readonly clearTrackseerrLocation: () => Promise<boolean>;
  readonly saveTrackseerrNotificationPrefs: (prefs: TrackseerrNotificationPrefItem[]) => Promise<boolean>;
  readonly addTrackseerrNotificationChannel: (
    payload: CreateTrackseerrNotificationChannel,
  ) => Promise<boolean>;
  readonly removeTrackseerrNotificationChannel: (id: string) => Promise<boolean>;
  readonly testNotificationChannel: (
    payload: TestTrackseerrNotificationChannel,
  ) => Promise<{ ok: boolean; message?: string } | null>;
  readonly addEreaderDevice: (input: CreateEreaderDeviceRequest) => Promise<boolean>;
  readonly removeEreaderDevice: (id: number) => Promise<boolean>;
}

export interface AccountFetchers {
  readonly summary: typeof fetchAccountSummary;
  readonly notificationPrefs: typeof fetchTrackseerrNotificationPrefs;
  readonly notificationChannels: typeof fetchTrackseerrNotificationChannels;
  readonly ereaderSettings: typeof fetchEreaderSettings;
}

const defaultFetchers = (): AccountFetchers => ({
  summary: fetchAccountSummary,
  notificationPrefs: fetchTrackseerrNotificationPrefs,
  notificationChannels: fetchTrackseerrNotificationChannels,
  ereaderSettings: fetchEreaderSettings,
});

/**
 * Loads everything the account sections show, in parallel. The e-reader settings are skipped
 * (resolved to null, no request) when no visible section needs them. The TrackSeerr notification
 * fetches resolve to "not configured" without a request while the music feature is unavailable.
 */
export function fetchAccountData(
  options: { readonly loadEreaders: boolean; readonly loadMusicNotifications?: boolean },
  fetchers: AccountFetchers = defaultFetchers(),
) {
  const loadMusicNotifications = options.loadMusicNotifications ?? true;
  return Promise.allSettled([
    fetchers.summary(),
    loadMusicNotifications ? fetchers.notificationPrefs() : Promise.resolve({ configured: false, requiresUserAuth: false, items: [] }),
    loadMusicNotifications ? fetchers.notificationChannels() : Promise.resolve({ configured: false, requiresUserAuth: false, items: [] }),
    options.loadEreaders ? fetchers.ereaderSettings() : Promise.resolve(null),
  ]);
}

export interface UseAccountOptions {
  /** Fetch the e-reader settings; false when no visible section shows them. Default true. */
  readonly loadEreaders?: boolean;
  /** Fetch the TrackSeerr notification settings; false while the music feature is unavailable. Default true. */
  readonly loadMusicNotifications?: boolean;
}

export function useAccount(
  csrfToken: string | null,
  userId: number | null,
  active = true,
  options: UseAccountOptions = {},
): UseAccountResult {
  const loadEreaders = options.loadEreaders ?? true;
  const loadMusicNotifications = options.loadMusicNotifications ?? true;
  const [summary, setSummary] = useState<AccountSummaryResponse | null>(null);
  const [notificationPrefs, setNotificationPrefs] = useState<TrackseerrNotificationPrefItem[]>([]);
  const [notificationPrefsConfigured, setNotificationPrefsConfigured] = useState<boolean>(false);
  const [notificationPrefsRequiresAuth, setNotificationPrefsRequiresAuth] = useState<boolean>(false);
  const [notificationChannels, setNotificationChannels] = useState<
    TrackseerrNotificationChannelItem[]
  >([]);
  const [notificationChannelsConfigured, setNotificationChannelsConfigured] = useState<boolean>(false);
  const [notificationChannelsRequiresAuth, setNotificationChannelsRequiresAuth] =
    useState<boolean>(false);
  const [ereaderDevices, setEreaderDevices] = useState<EreaderDevice[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    loadSeqRef.current += 1;
    setSummary(null);
    setNotificationPrefs([]);
    setNotificationPrefsConfigured(false);
    setNotificationPrefsRequiresAuth(false);
    setNotificationChannels([]);
    setNotificationChannelsConfigured(false);
    setNotificationChannelsRequiresAuth(false);
    setEreaderDevices([]);
    setSmtpConfigured(false);
    setError(null);
    setSuccessMessage(null);
    setLoading(false);
    setSaving(false);
  }, [userId]);

  const clearFeedback = useCallback((): void => {
    setError(null);
    setSuccessMessage(null);
  }, []);

  const loadAll = useCallback(async (): Promise<void> => {
    if (userId === null) {
      return;
    }

    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);

    const [summaryRes, prefsRes, channelsRes, ereaderRes] = await fetchAccountData({ loadEreaders, loadMusicNotifications });

    if (!mountedRef.current || seq !== loadSeqRef.current) {
      return;
    }

    if (summaryRes.status === 'fulfilled') {
      setSummary(summaryRes.value);
    } else {
      setError(
        summaryRes.reason instanceof Error
          ? summaryRes.reason.message
          : 'Failed to load account summary.',
      );
    }

    if (prefsRes.status === 'fulfilled') {
      setNotificationPrefs(prefsRes.value.items);
      setNotificationPrefsConfigured(prefsRes.value.configured);
      setNotificationPrefsRequiresAuth(prefsRes.value.requiresUserAuth === true);
    }

    if (channelsRes.status === 'fulfilled') {
      setNotificationChannels(channelsRes.value.items);
      setNotificationChannelsConfigured(channelsRes.value.configured);
      setNotificationChannelsRequiresAuth(channelsRes.value.requiresUserAuth === true);
    }

    if (ereaderRes.status === 'fulfilled' && ereaderRes.value !== null) {
      setEreaderDevices(ereaderRes.value.devices);
      setSmtpConfigured(ereaderRes.value.smtpConfigured);
    }

    setLoading(false);
  }, [userId, loadEreaders, loadMusicNotifications]);

  useEffect(() => {
    if (!active || userId === null) {
      return;
    }
    void loadAll();
  }, [active, userId, loadAll]);

  const requireToken = useCallback((): string | null => {
    if (!csrfToken) {
      setError('Session token missing. Please reload the page.');
      return null;
    }
    return csrfToken;
  }, [csrfToken]);

  const saveSeerrNotifications = useCallback(
    async (patch: Partial<SeerrUserNotificationSettings>): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const updated = await updateSeerrNotifications(patch, token);
        if (!mountedRef.current) return false;
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                seerr: {
                  ...prev.seerr,
                  notifications: updated,
                },
              }
            : prev,
        );
        setSuccessMessage('Seerr notification settings saved.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to save Seerr notifications.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const saveTrackseerrScrobbles = useCallback(
    async (patch: TrackseerrScrobbleConfigUpdate): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const updated = await updateTrackseerrScrobbles(patch, token);
        if (!mountedRef.current) return false;
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                trackseerr: {
                  ...prev.trackseerr,
                  scrobbles: updated,
                },
              }
            : prev,
        );
        setSuccessMessage('Scrobble settings saved.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to save scrobble settings.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const saveTrackseerrLocation = useCallback(
    async (loc: UpdateTrackseerrConcertLocation): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const updated = await updateTrackseerrLocation(loc, token);
        if (!mountedRef.current) return false;
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                trackseerr: {
                  ...prev.trackseerr,
                  location: updated,
                },
              }
            : prev,
        );
        setSuccessMessage('Concert location saved.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to save concert location.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const clearTrackseerrLocation = useCallback(async (): Promise<boolean> => {
    const token = requireToken();
    if (!token) return false;
    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      await deleteTrackseerrLocation(token);
      if (!mountedRef.current) return false;
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              trackseerr: {
                ...prev.trackseerr,
                location: null,
              },
            }
          : prev,
      );
      setSuccessMessage('Concert location cleared.');
      return true;
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to clear concert location.');
      }
      return false;
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }, [requireToken]);

  const saveTrackseerrNotificationPrefs = useCallback(
    async (prefs: TrackseerrNotificationPrefItem[]): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const updated = await updateTrackseerrNotificationPrefs(prefs, token);
        if (!mountedRef.current) return false;
        setNotificationPrefs(updated);
        setSuccessMessage('Music notification preferences saved.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(
            err instanceof Error ? err.message : 'Failed to save music notification preferences.',
          );
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const addTrackseerrNotificationChannel = useCallback(
    async (payload: CreateTrackseerrNotificationChannel): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const created = await createTrackseerrNotificationChannel(payload, token);
        if (!mountedRef.current) return false;
        setNotificationChannels((prev) => [...prev, created]);
        setSuccessMessage('Notification channel added.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to add notification channel.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const removeTrackseerrNotificationChannel = useCallback(
    async (id: string): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        await deleteTrackseerrNotificationChannel(id, token);
        if (!mountedRef.current) return false;
        setNotificationChannels((prev) => prev.filter((item) => item.id !== id));
        setSuccessMessage('Notification channel removed.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to remove notification channel.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const testNotificationChannel = useCallback(
    async (
      payload: TestTrackseerrNotificationChannel,
    ): Promise<{ ok: boolean; message?: string } | null> => {
      const token = requireToken();
      if (!token) return null;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const result = await testTrackseerrNotificationChannel(payload, token);
        if (mountedRef.current) {
          if (result.ok) {
            setSuccessMessage(result.message ?? 'Test notification sent.');
          } else {
            setError(result.message ?? 'Test notification failed.');
          }
        }
        return result;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to test notification channel.');
        }
        return null;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const addEreaderDevice = useCallback(
    async (input: CreateEreaderDeviceRequest): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const created = await createEreaderDevice(input, token);
        if (!mountedRef.current) return false;
        setEreaderDevices((prev) => [...prev, created]);
        setSuccessMessage('e-Reader device added.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to add e-Reader device.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  const removeEreaderDevice = useCallback(
    async (id: number): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      try {
        await deleteEreaderDevice(id, token);
        if (!mountedRef.current) return false;
        setEreaderDevices((prev) => prev.filter((d) => d.id !== id));
        setSuccessMessage('e-Reader device removed.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to remove e-Reader device.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken],
  );

  return {
    summary,
    notificationPrefs,
    notificationPrefsConfigured,
    notificationPrefsRequiresAuth,
    notificationChannels,
    notificationChannelsConfigured,
    notificationChannelsRequiresAuth,
    ereaderDevices,
    smtpConfigured,
    loading,
    saving,
    error,
    successMessage,
    clearFeedback,
    reload: loadAll,
    saveSeerrNotifications,
    saveTrackseerrScrobbles,
    saveTrackseerrLocation,
    clearTrackseerrLocation,
    saveTrackseerrNotificationPrefs,
    addTrackseerrNotificationChannel,
    removeTrackseerrNotificationChannel,
    testNotificationChannel,
    addEreaderDevice,
    removeEreaderDevice,
  };
}
