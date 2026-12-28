import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AccountSummaryResponse,
  CreateEreaderDeviceRequest,
  EreaderDevice,
  UpdateEreaderDeviceRequest,
} from '@homelobby/shared';
import { useSharedEreaders } from '../actions';
import type { PanelNotice } from '../account/panels';
import { reapplySaved, withIntegrationData, type SavedIntegrationData } from '../account/summaryState';
import {
  createEreaderDevice,
  deleteEreaderDevice,
  fetchAccountSummary,
  fetchEreaderSettings,
  updateEreaderDevice as updateEreaderDeviceApi,
} from '../services';

export interface UseAccountResult {
  readonly summary: AccountSummaryResponse | null;
  readonly ereaderDevices: readonly EreaderDevice[];
  readonly smtpConfigured: boolean;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly actionError: string | null;
  readonly successMessage: string | null;
  readonly clearFeedback: () => void;
  /** Shows a panel's outcome in the banner above the sections. */
  readonly notify: (notice: PanelNotice) => void;
  /** Replaces one integration's payload in `summary` (a panel's confirmed save). */
  readonly updateIntegrationData: (integration: string, next: unknown) => void;
  readonly reload: () => Promise<void>;
  readonly addEreaderDevice: (input: CreateEreaderDeviceRequest) => Promise<boolean>;
  readonly updateEreaderDevice: (id: number, input: UpdateEreaderDeviceRequest) => Promise<boolean>;
  readonly removeEreaderDevice: (id: number) => Promise<boolean>;
}

export interface AccountFetchers {
  readonly summary: typeof fetchAccountSummary;
  readonly ereaderSettings: typeof fetchEreaderSettings;
}

const defaultFetchers = (): AccountFetchers => ({
  summary: fetchAccountSummary,
  ereaderSettings: fetchEreaderSettings,
});

/**
 * Loads what the account page itself shows, in parallel. The e-reader settings are skipped
 * (resolved to null, no request) when no visible section needs them. Each integration's own
 * settings are fetched by its panel.
 */
export function fetchAccountData(
  options: { readonly loadEreaders: boolean },
  fetchers: AccountFetchers = defaultFetchers(),
) {
  return Promise.allSettled([
    fetchers.summary(),
    options.loadEreaders ? fetchers.ereaderSettings() : Promise.resolve(null),
  ]);
}

export interface UseAccountOptions {
  /** Fetch the e-reader settings; false when no visible section shows them. Default true. */
  readonly loadEreaders?: boolean;
}

export function useAccount(
  csrfToken: string | null,
  userId: number | null,
  active = true,
  options: UseAccountOptions = {},
): UseAccountResult {
  const loadEreaders = options.loadEreaders ?? true;
  const sharedEreaders = useSharedEreaders();
  const sharedEreadersRef = useRef(sharedEreaders);
  sharedEreadersRef.current = sharedEreaders;
  const [summary, setSummary] = useState<AccountSummaryResponse | null>(null);
  const [localEreaderDevices, setLocalEreaderDevices] = useState<EreaderDevice[]>([]);
  const [localSmtpConfigured, setLocalSmtpConfigured] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  // Payloads saved while a load is in flight: that load may have read the server before the save.
  const savedRef = useRef<SavedIntegrationData>({});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    loadSeqRef.current += 1;
    savedRef.current = {};
    setSummary(null);
    setLocalEreaderDevices([]);
    setLocalSmtpConfigured(false);
    setError(null);
    setActionError(null);
    setSuccessMessage(null);
    setLoading(false);
    setSaving(false);
  }, [userId]);

  const clearFeedback = useCallback((): void => {
    setActionError(null);
    setSuccessMessage(null);
  }, []);

  const notify = useCallback((notice: PanelNotice): void => {
    if (!mountedRef.current) return;
    if (notice.kind === 'success') {
      setActionError(null);
      setSuccessMessage(notice.message);
    } else {
      setSuccessMessage(null);
      setActionError(notice.message);
    }
  }, []);

  const updateIntegrationData = useCallback((integration: string, next: unknown): void => {
    savedRef.current = { ...savedRef.current, [integration]: next };
    setSummary((prev) => withIntegrationData(prev, integration, next));
  }, []);

  const loadAll = useCallback(async (): Promise<void> => {
    if (userId === null) {
      return;
    }

    const seq = ++loadSeqRef.current;
    savedRef.current = {};
    setLoading(true);
    setError(null);

    const [summaryRes, ereaderRes] = await fetchAccountData({ loadEreaders });

    if (!mountedRef.current || seq !== loadSeqRef.current) {
      return;
    }

    if (summaryRes.status === 'fulfilled') {
      setSummary(reapplySaved(summaryRes.value, savedRef.current));
    } else {
      setError(
        summaryRes.reason instanceof Error
          ? summaryRes.reason.message
          : 'Failed to load account summary.',
      );
    }

    if (ereaderRes.status === 'fulfilled' && ereaderRes.value !== null) {
      const ereaders = sharedEreadersRef.current;
      if (ereaders !== null) {
        ereaders.applySettings(ereaderRes.value);
      } else {
        setLocalEreaderDevices(ereaderRes.value.devices);
        setLocalSmtpConfigured(ereaderRes.value.smtpConfigured);
      }
    }

    setLoading(false);
  }, [userId, loadEreaders]);

  useEffect(() => {
    if (!active || userId === null) {
      return;
    }
    void loadAll();
  }, [active, userId, loadAll]);

  const requireToken = useCallback((): string | null => {
    if (!csrfToken) {
      setActionError('Session token missing. Please reload the page.');
      return null;
    }
    return csrfToken;
  }, [csrfToken]);

  const addEreaderDevice = useCallback(
    async (input: CreateEreaderDeviceRequest): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setActionError(null);
      setSuccessMessage(null);
      try {
        const created = await createEreaderDevice(input, token);
        if (!mountedRef.current) return false;
        if (sharedEreaders !== null) {
          await sharedEreaders.reload();
        } else {
          setLocalEreaderDevices((prev) => [...prev, created]);
        }
        setSuccessMessage('e-Reader device added.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setActionError(err instanceof Error ? err.message : 'Failed to add e-Reader device.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken, sharedEreaders],
  );

  const updateEreaderDevice = useCallback(
    async (id: number, input: UpdateEreaderDeviceRequest): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setActionError(null);
      setSuccessMessage(null);
      try {
        const updated = await updateEreaderDeviceApi(id, input, token);
        if (!mountedRef.current) return false;
        if (sharedEreaders !== null) {
          sharedEreaders.applySettings(updated);
        } else {
          setLocalEreaderDevices(updated.devices);
          setLocalSmtpConfigured(updated.smtpConfigured);
        }
        setSuccessMessage('e-Reader device updated.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setActionError(err instanceof Error ? err.message : 'Failed to update e-Reader device.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken, sharedEreaders],
  );

  const removeEreaderDevice = useCallback(
    async (id: number): Promise<boolean> => {
      const token = requireToken();
      if (!token) return false;
      setSaving(true);
      setActionError(null);
      setSuccessMessage(null);
      try {
        await deleteEreaderDevice(id, token);
        if (!mountedRef.current) return false;
        if (sharedEreaders !== null) {
          await sharedEreaders.reload();
        } else {
          setLocalEreaderDevices((prev) => prev.filter((d) => d.id !== id));
        }
        setSuccessMessage('e-Reader device removed.');
        return true;
      } catch (err: unknown) {
        if (mountedRef.current) {
          setActionError(err instanceof Error ? err.message : 'Failed to remove e-Reader device.');
        }
        return false;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [requireToken, sharedEreaders],
  );

  const ereaderDevices = sharedEreaders !== null ? sharedEreaders.devices : localEreaderDevices;
  const smtpConfigured =
    sharedEreaders !== null ? sharedEreaders.smtpConfigured : localSmtpConfigured;

  return {
    summary,
    ereaderDevices,
    smtpConfigured,
    loading,
    saving,
    error,
    actionError,
    successMessage,
    clearFeedback,
    notify,
    updateIntegrationData,
    reload: loadAll,
    addEreaderDevice,
    updateEreaderDevice,
    removeEreaderDevice,
  };
}
