import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  MediaRequestOptions,
  MediaRequestSelectedOptions,
  MediaRequestServerOption,
  MediaRequestType,
  MediaRequestUserOption,
} from '@homelobby/shared';
import { fetchMediaRequestOptions } from '../services';

const EMPTY_SELECTED: MediaRequestSelectedOptions = {
  serverId: null,
  profileId: null,
  rootFolder: null,
  languageProfileId: null,
  tags: [],
};

export interface UseMediaRequestOptionsParams {
  readonly enabled: boolean;
  readonly mediaType: MediaRequestType | null;
  readonly tmdbId: number | null;
  readonly initialOptions?: MediaRequestOptions | null;
}

export interface UseMediaRequestOptionsResult {
  readonly options: MediaRequestOptions | null;
  readonly selected: MediaRequestSelectedOptions;
  readonly selectedServer: MediaRequestServerOption | null;
  readonly serverControls4k: boolean;
  readonly onBehalfOfSeerrUserId: number | null;
  readonly selectedOnBehalfOfUser: MediaRequestUserOption | null;
  readonly ignoreQuota: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly selectServer: (serverId: number) => void;
  readonly selectProfile: (profileId: number) => void;
  readonly selectRootFolder: (rootFolder: string) => void;
  readonly selectLanguageProfile: (languageProfileId: number) => void;
  readonly toggleTag: (tagId: number) => void;
  readonly selectOnBehalfOfUser: (seerrUserId: number | null) => void;
  readonly setIgnoreQuota: (ignore: boolean) => void;
  readonly loadFor4k: (is4k: boolean) => void;
}

/**
 * Loads and manages Seerr-style advanced request options (servers, quality profiles, root folders,
 * language profiles, tags, and anime defaults) for the active media title.
 * Mirrors Seerr's `AdvancedRequester` (`seerr-team/seerr`:
 * `src/components/RequestModal/AdvancedRequester/index.tsx`).
 */
export function useMediaRequestOptions({
  enabled,
  mediaType,
  tmdbId,
  initialOptions,
}: UseMediaRequestOptionsParams): UseMediaRequestOptionsResult {
  const [options, setOptions] = useState<MediaRequestOptions | null>(initialOptions ?? null);
  const [selected, setSelected] = useState<MediaRequestSelectedOptions>(
    initialOptions?.selected ?? EMPTY_SELECTED,
  );
  const [onBehalfOfSeerrUserId, setOnBehalfOfSeerrUserId] = useState<number | null>(null);
  const [ignoreQuota, setIgnoreQuotaState] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const reqIdRef = useRef<number>(0);

  const loadOptions = useCallback(
    async (extra?: { readonly serverId?: number; readonly is4k?: boolean }): Promise<void> => {
      if (!mediaType || tmdbId === null) {
        return;
      }
      const reqId = reqIdRef.current + 1;
      reqIdRef.current = reqId;
      setLoading(true);
      setError(null);
      try {
        const fetched = await fetchMediaRequestOptions({
          mediaType,
          tmdbId,
          ...(extra?.serverId !== undefined ? { serverId: extra.serverId } : {}),
          ...(extra?.is4k !== undefined ? { is4k: extra.is4k } : {}),
        });
        if (reqIdRef.current !== reqId) {
          return;
        }
        setOptions(fetched);
        setSelected(fetched.selected);
      } catch (err: unknown) {
        if (reqIdRef.current !== reqId) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load request options');
      } finally {
        if (reqIdRef.current === reqId) {
          setLoading(false);
        }
      }
    },
    [mediaType, tmdbId],
  );

  useEffect(() => {
    setOnBehalfOfSeerrUserId(null);
    setIgnoreQuotaState(false);
    if (initialOptions !== undefined) {
      setOptions(initialOptions);
      setSelected(initialOptions?.selected ?? EMPTY_SELECTED);
      setLoading(false);
      setError(null);
      return;
    }
    if (!enabled || !mediaType || tmdbId === null) {
      reqIdRef.current += 1;
      setOptions(null);
      setSelected(EMPTY_SELECTED);
      setLoading(false);
      setError(null);
      return;
    }
    void loadOptions();
  }, [enabled, mediaType, tmdbId, initialOptions, loadOptions]);

  const selectServer = useCallback(
    (serverId: number): void => {
      setSelected((prev) => ({ ...prev, serverId }));
      if (initialOptions === undefined) {
        void loadOptions({ serverId });
      }
    },
    [initialOptions, loadOptions],
  );

  const selectProfile = useCallback((profileId: number): void => {
    setSelected((prev) => ({ ...prev, profileId }));
  }, []);

  const selectRootFolder = useCallback((rootFolder: string): void => {
    setSelected((prev) => ({ ...prev, rootFolder }));
  }, []);

  const selectLanguageProfile = useCallback((languageProfileId: number): void => {
    setSelected((prev) => ({ ...prev, languageProfileId }));
  }, []);

  const toggleTag = useCallback((tagId: number): void => {
    setSelected((prev) => {
      const exists = prev.tags.includes(tagId);
      const nextTags = exists ? prev.tags.filter((id) => id !== tagId) : [...prev.tags, tagId];
      return { ...prev, tags: nextTags };
    });
  }, []);

  const selectOnBehalfOfUser = useCallback((seerrUserId: number | null): void => {
    setOnBehalfOfSeerrUserId(seerrUserId);
  }, []);

  const setIgnoreQuota = useCallback((ignore: boolean): void => {
    setIgnoreQuotaState(ignore);
  }, []);

  const loadFor4k = useCallback(
    (is4k: boolean): void => {
      if (initialOptions !== undefined) {
        if (options) {
          const target =
            options.servers.find((s) => s.isDefault && s.is4k === is4k) ??
            options.servers.find((s) => s.is4k === is4k);
          if (target) {
            setSelected((prev) => ({ ...prev, serverId: target.id }));
          }
        }
        return;
      }
      void loadOptions({ is4k });
    },
    [initialOptions, options, loadOptions],
  );

  const selectedServer = useMemo<MediaRequestServerOption | null>(() => {
    if (!options || selected.serverId === null) {
      return null;
    }
    return options.servers.find((s) => s.id === selected.serverId) ?? null;
  }, [options, selected.serverId]);

  const serverControls4k = useMemo<boolean>(
    () => Boolean(options?.canAdvanced && options.servers.some((s) => s.is4k)),
    [options],
  );

  const selectedOnBehalfOfUser = useMemo<MediaRequestUserOption | null>(() => {
    if (!options || onBehalfOfSeerrUserId === null) {
      return null;
    }
    return options.users.find((u) => u.id === onBehalfOfSeerrUserId) ?? null;
  }, [options, onBehalfOfSeerrUserId]);

  return {
    options,
    selected,
    selectedServer,
    serverControls4k,
    onBehalfOfSeerrUserId,
    selectedOnBehalfOfUser,
    ignoreQuota,
    loading,
    error,
    selectServer,
    selectProfile,
    selectRootFolder,
    selectLanguageProfile,
    toggleTag,
    selectOnBehalfOfUser,
    setIgnoreQuota,
    loadFor4k,
  };
}
