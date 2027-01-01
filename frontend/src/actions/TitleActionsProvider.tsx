import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  FEATURE_IDS,
  type EreaderDevice,
  type EreaderSettingsResponse,
  type IssueProviderInfo,
  type QuotaGroup,
  type SaveItemRequest,
  type SavedItem,
  type SeerrMediaItem,
  type SendBookToEreaderRequest,
  type SendBookToEreaderResponse,
  type WatchlistResponse,
} from '@homelobby/shared';
import type { DetailOpenExtras, DetailRef } from '../detail';
import { useFeatureChecker } from '../features';
import { useIssueProviders } from '../hooks/useIssueProviders';
import { messageOf } from '../hooks/usePagedCatalog';
import { SavedItemsContext } from './savedContext';
import {
  deleteSavedItem,
  fetchAccountSummary,
  fetchEreaderSettings,
  addToWatchlist,
  fetchMediaBackendInfo,
  fetchSavedItems,
  fetchWatchlist,
  removeFromWatchlist,
  resolveTitleLinks,
  saveItem,
  sendBookToEreader,
} from '../services';
import { useToast } from '../components/ui';
import { ReportIssueModal } from '../components/media/ReportIssueModal';
import type { ReportIssueDescriptor } from '../components/views/issues/issuesRegistry';
import { EMPTY_TITLE_LINKS, EMPTY_WATCHLIST } from './emptyApis';
import { createDefaultTitleActionRegistry } from './registry';
import { createTitleLinkResolver, type TitleLinkResolver } from './titleLinks';
import type {
  EreadersApi,
  MediaBackendInfo,
  QuotaBucketEntry,
  QuotaLookup,
  SavedItemsApi,
  TitleActionContext,
  TitleActionContextOverrides,
  TitleActionItem,
  TitleActionRegistry,
  TitleActionSurface,
  TitleActionTarget,
  TitleLinkLookup,
  WatchlistApi,
} from './types';

interface WatchlistState {
  readonly items: readonly SeerrMediaItem[];
  readonly provider: WatchlistResponse['provider'] | null;
  readonly relink: WatchlistResponse['relink'];
  readonly keys: ReadonlySet<string>;
  readonly loaded: boolean;
}

const EMPTY_WATCHLIST_STATE: WatchlistState = {
  items: [],
  provider: null,
  relink: null,
  keys: new Set(),
  loaded: false,
};

interface TitleActionsStore {
  readonly registry: TitleActionRegistry;
  readonly context: TitleActionContext;
  readonly openReportIssueWithCsrf: (
    descriptor: ReportIssueDescriptor,
    onSubmitted?: () => void,
    csrfOverride?: string | null,
  ) => void;
  readonly reloadEreaders: () => Promise<void>;
  readonly reloadEreadersIfStale: () => void;
  readonly applyEreaderSettings: (settings: EreaderSettingsResponse) => void;
  readonly watchlist: WatchlistState;
  readonly reloadWatchlist: () => Promise<void>;
}

const TitleActionsReactContext = createContext<TitleActionsStore | null>(null);

const DEFAULT_TITLE_ACTION_REGISTRY: TitleActionRegistry = createDefaultTitleActionRegistry();

function savedKey(kind: string, itemId: string): string {
  return `${kind}:${itemId}`;
}

function noop(): void {}

const EMPTY_SAVED_API: SavedItemsApi = {
  items: [],
  isSaved: () => false,
  isBusy: () => false,
  toggle: async () => undefined,
  remove: async () => undefined,
};

const EMPTY_EREADERS_API: EreadersApi = {
  smtpConfigured: false,
  devices: [],
  reload: async () => undefined,
  send: async () => {
    throw new Error('e-Reader sending is not available outside TitleActionsProvider.');
  },
};

const EREADER_STALE_MS = 60_000;

const EMPTY_QUOTAS: QuotaLookup = {
  groups: [],
  get: () => null,
  refresh: async () => undefined,
};

function buildQuotaLookup(
  groups: readonly QuotaGroup[],
  refresh: () => Promise<void>,
): QuotaLookup {
  const byKey = new Map<string, QuotaBucketEntry>();
  for (const group of groups) {
    for (const entry of group.buckets) {
      const key = `${group.integration}:${entry.kind}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          integration: group.integration,
          kind: entry.kind,
          label: entry.label,
          bucket: entry.bucket,
          ...(entry.note !== undefined ? { note: entry.note } : {}),
        });
      }
    }
  }
  return {
    groups,
    get: (integration: string, kind: string): QuotaBucketEntry | null =>
      byKey.get(`${integration}:${kind}`) ?? null,
    refresh,
  };
}

export interface TitleActionsProviderProps {
  readonly children: ReactNode;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Signed-in viewer's username; used to recognise the viewer's own requests. */
  readonly username?: string | null;
  readonly isAdmin: boolean;
  readonly navigate: (route: string) => void;
  readonly openDetail?: (ref: DetailRef, extras?: DetailOpenExtras) => void;
  /** Optional custom registry; defaults to a registry populated with built-in adapters. */
  readonly registry?: TitleActionRegistry;
  /** Optional pre-resolved media backend capabilities. */
  readonly mediaBackend?: MediaBackendInfo | null;
  /** Optional async loader for media backend capabilities; absence or errors are tolerated. */
  readonly loadMediaBackend?: () => Promise<MediaBackendInfo | null>;
  /** Initial data overrides (primarily for testing). */
  readonly initialSavedItems?: readonly SavedItem[];
  readonly initialQuotas?: readonly QuotaGroup[];
  readonly initialIssueProviders?: readonly IssueProviderInfo[];
  readonly initialEreaders?: {
    readonly smtpConfigured: boolean;
    readonly devices: readonly EreaderDevice[];
  };
  /** Disables automatic background fetches (useful in isolated tests). */
  readonly skipFetch?: boolean;
}

interface ReportModalState {
  readonly descriptor: ReportIssueDescriptor;
  readonly onSubmitted?: () => void;
  readonly csrfOverride?: string | null;
}

/**
 * App-level provider supplying the shared `TitleActionRegistry` and `TitleActionContext`
 * (saved items, e-readers, quotas, issue providers, media backend capabilities, navigation,
 * detail opening, toast, and shared `ReportIssueModal` host).
 */
export function TitleActionsProvider({
  children,
  csrfToken,
  userId,
  username,
  isAdmin,
  navigate,
  openDetail = noop,
  registry: registryProp,
  mediaBackend: mediaBackendProp,
  loadMediaBackend,
  initialSavedItems,
  initialQuotas,
  initialIssueProviders,
  initialEreaders,
  skipFetch = false,
}: TitleActionsProviderProps): JSX.Element {
  const featureAvailable = useFeatureChecker();
  const toast = useToast();
  const defaultRegistryRef = useRef<TitleActionRegistry | null>(null);
  if (defaultRegistryRef.current === null) {
    defaultRegistryRef.current = createDefaultTitleActionRegistry();
  }
  const registry = registryProp ?? defaultRegistryRef.current;

  const [savedItems, setSavedItems] = useState<readonly SavedItem[]>(initialSavedItems ?? []);
  const [busySavedKeys, setBusySavedKeys] = useState<ReadonlySet<string>>(new Set());
  const [savedLoadError, setSavedLoadError] = useState<string | null>(null);
  // Bumped by every newer load or mutation so a slow, older load cannot overwrite it.
  const savedSeqRef = useRef<number>(0);
  const [ereaderState, setEreaderState] = useState<{
    readonly smtpConfigured: boolean;
    readonly devices: readonly EreaderDevice[];
  }>(initialEreaders ?? { smtpConfigured: false, devices: [] });
  const [quotaGroups, setQuotaGroups] = useState<readonly QuotaGroup[]>(initialQuotas ?? []);
  const [loadedMediaBackend, setLoadedMediaBackend] = useState<MediaBackendInfo | null>(
    mediaBackendProp ?? null,
  );
  const [reportModal, setReportModal] = useState<ReportModalState | null>(null);
  const [watchlistState, setWatchlistState] = useState<WatchlistState>(EMPTY_WATCHLIST_STATE);
  const [busyWatchlistKeys, setBusyWatchlistKeys] = useState<ReadonlySet<string>>(new Set());
  const [titleLinkVersion, setTitleLinkVersion] = useState<number>(0);
  const watchlistInFlightRef = useRef<Promise<void> | null>(null);
  const watchlistSeqRef = useRef<number>(0);

  const issuesEnabled =
    !skipFetch &&
    initialIssueProviders === undefined &&
    userId !== null &&
    featureAvailable(FEATURE_IDS.issues);
  const fetchedIssueProviders = useIssueProviders(issuesEnabled);
  const issueProviders: readonly IssueProviderInfo[] =
    initialIssueProviders ?? fetchedIssueProviders.providers ?? [];

  const reloadSaved = useCallback(async (): Promise<void> => {
    if (skipFetch || initialSavedItems !== undefined || userId === null) {
      return;
    }
    const seq = ++savedSeqRef.current;
    try {
      const items = await fetchSavedItems();
      if (savedSeqRef.current !== seq) return;
      setSavedItems(items);
      setSavedLoadError(null);
    } catch (err: unknown) {
      if (savedSeqRef.current !== seq) return;
      console.warn('[TitleActionsProvider] Failed to load saved items:', err);
      setSavedLoadError(messageOf(err, 'Unable to load saved items.'));
    }
  }, [userId, skipFetch, initialSavedItems]);

  // Load saved items once per signed-in user.
  useEffect(() => {
    if (skipFetch || initialSavedItems !== undefined) {
      return;
    }
    if (userId === null) {
      savedSeqRef.current += 1;
      setSavedItems([]);
      setSavedLoadError(null);
      return;
    }
    void reloadSaved();
  }, [userId, skipFetch, initialSavedItems, reloadSaved]);

  // Load e-reader settings when books or e-reader delivery is available, and expose reload().
  const canUseEreaders =
    featureAvailable(FEATURE_IDS.ereaderDelivery) || featureAvailable(FEATURE_IDS.books);
  const mountedRef = useRef<boolean>(true);
  const lastEreaderLoadedAtRef = useRef<number>(0);
  const ereaderInFlightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyEreaderSettings = useCallback((settings: EreaderSettingsResponse): void => {
    if (!mountedRef.current) return;
    setEreaderState({ smtpConfigured: settings.smtpConfigured, devices: settings.devices });
    lastEreaderLoadedAtRef.current = Date.now();
  }, []);

  const reloadEreaders = useCallback(async (): Promise<void> => {
    if (skipFetch || initialEreaders !== undefined || userId === null || !canUseEreaders) {
      return;
    }
    if (ereaderInFlightRef.current !== null) {
      return ereaderInFlightRef.current;
    }
    const pending = fetchEreaderSettings()
      .then((res) => {
        if (!mountedRef.current) return;
        setEreaderState({ smtpConfigured: res.smtpConfigured, devices: res.devices });
        lastEreaderLoadedAtRef.current = Date.now();
      })
      .catch((err: unknown) => {
        if (mountedRef.current) {
          console.warn('[TitleActionsProvider] Failed to load e-reader settings:', err);
        }
      })
      .finally(() => {
        ereaderInFlightRef.current = null;
      });
    ereaderInFlightRef.current = pending;
    return pending;
  }, [skipFetch, initialEreaders, userId, canUseEreaders]);

  const reloadEreadersIfStale = useCallback((): void => {
    if (skipFetch || initialEreaders !== undefined || userId === null || !canUseEreaders) {
      return;
    }
    if (Date.now() - lastEreaderLoadedAtRef.current > EREADER_STALE_MS) {
      void reloadEreaders();
    }
  }, [skipFetch, initialEreaders, userId, canUseEreaders, reloadEreaders]);

  useEffect(() => {
    if (skipFetch || initialEreaders !== undefined) {
      return;
    }
    if (userId === null || !canUseEreaders) {
      lastEreaderLoadedAtRef.current = 0;
      setEreaderState({ smtpConfigured: false, devices: [] });
      return;
    }
    void reloadEreaders();
  }, [userId, canUseEreaders, skipFetch, initialEreaders, reloadEreaders]);

  // Load quotas from account summary once per signed-in user.
  const refreshQuotas = useCallback(async (): Promise<void> => {
    if (userId === null) {
      setQuotaGroups([]);
      return;
    }
    try {
      const summary = await fetchAccountSummary();
      setQuotaGroups(summary.quotas);
    } catch (err: unknown) {
      console.warn('[TitleActionsProvider] Failed to load quotas:', err);
    }
  }, [userId]);

  useEffect(() => {
    if (skipFetch || initialQuotas !== undefined) {
      return;
    }
    if (userId === null) {
      setQuotaGroups([]);
      return;
    }
    let cancelled = false;
    void fetchAccountSummary()
      .then((summary) => {
        if (!cancelled) setQuotaGroups(summary.quotas);
      })
      .catch((err: unknown) => {
        if (!cancelled) console.warn('[TitleActionsProvider] Failed to load quotas:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, skipFetch, initialQuotas]);

  // Load media backend capabilities once when movies_tv is available (or custom loader supplied).
  const canUseMoviesTv = featureAvailable(FEATURE_IDS.moviesTv);
  useEffect(() => {
    if (mediaBackendProp !== undefined) {
      setLoadedMediaBackend(mediaBackendProp);
    }
  }, [mediaBackendProp]);

  useEffect(() => {
    if (skipFetch || mediaBackendProp !== undefined) {
      return;
    }
    if (userId === null || (!loadMediaBackend && !canUseMoviesTv)) {
      setLoadedMediaBackend(null);
      return;
    }
    let cancelled = false;
    const loader = loadMediaBackend ?? fetchMediaBackendInfo;
    void loader()
      .then((info) => {
        if (!cancelled) setLoadedMediaBackend(info);
      })
      .catch((err: unknown) => {
        if (!cancelled) console.warn('[TitleActionsProvider] Media backend info unavailable:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, canUseMoviesTv, skipFetch, mediaBackendProp, loadMediaBackend]);

  // Launch links are resolved in per-frame batches and remembered for the whole session.
  const resolverRef = useRef<TitleLinkResolver | null>(null);
  const csrfRef = useRef<string | null>(csrfToken);
  csrfRef.current = csrfToken;
  useEffect(() => {
    if (skipFetch || userId === null) {
      return undefined;
    }
    const resolver = createTitleLinkResolver({
      fetcher: (targets) => resolveTitleLinks(targets, csrfRef.current),
      onChange: () => setTitleLinkVersion((v) => v + 1),
      onError: (err) => console.warn('[TitleActionsProvider] Title links unavailable:', err),
    });
    resolverRef.current = resolver;
    setTitleLinkVersion((v) => v + 1);
    return () => {
      resolver.dispose();
      if (resolverRef.current === resolver) resolverRef.current = null;
    };
  }, [userId, skipFetch]);

  const titleLinksApi = useMemo<TitleLinkLookup>(() => {
    const resolver = resolverRef.current;
    if (resolver === null) return EMPTY_TITLE_LINKS;
    return { get: (target) => resolver.get(target) };
    // The version bump after every settled batch hands consumers a fresh lookup so they re-resolve.
  }, [titleLinkVersion]);

  // Load the viewer's watchlist once when signed in and movies/TV is available, and expose reload().
  const loadWatchlist = useCallback(
    async (force: boolean): Promise<void> => {
      if (userId === null || !canUseMoviesTv) {
        watchlistSeqRef.current += 1;
        watchlistInFlightRef.current = null;
        if (mountedRef.current) {
          setWatchlistState(EMPTY_WATCHLIST_STATE);
        }
        return;
      }
      if (!force && watchlistInFlightRef.current !== null) {
        return watchlistInFlightRef.current;
      }
      const seq = ++watchlistSeqRef.current;
      const pending = fetchWatchlist()
        .then((res) => {
          if (!mountedRef.current || seq !== watchlistSeqRef.current) {
            return;
          }
          setWatchlistState({
            items: res.items,
            provider: res.provider,
            relink: res.relink,
            keys: new Set(res.items.map((item) => `${item.mediaType}:${item.id}`)),
            loaded: true,
          });
        })
        .catch((err: unknown) => {
          if (mountedRef.current && seq === watchlistSeqRef.current) {
            console.warn('[TitleActionsProvider] Failed to load watchlist:', err);
          }
        })
        .finally(() => {
          if (watchlistInFlightRef.current === pending) {
            watchlistInFlightRef.current = null;
          }
        });
      watchlistInFlightRef.current = pending;
      return pending;
    },
    [userId, canUseMoviesTv],
  );

  const reloadWatchlist = useCallback((): Promise<void> => loadWatchlist(false), [loadWatchlist]);

  useEffect(() => {
    if (skipFetch) {
      return;
    }
    if (userId === null || !canUseMoviesTv) {
      watchlistSeqRef.current += 1;
      watchlistInFlightRef.current = null;
      setWatchlistState(EMPTY_WATCHLIST_STATE);
      return;
    }
    void reloadWatchlist();
  }, [userId, canUseMoviesTv, skipFetch, reloadWatchlist]);

  const watchlistApi = useMemo<WatchlistApi>(() => {
    const keyOf = (mediaType: 'movie' | 'tv', tmdbId: number): string => `${mediaType}:${tmdbId}`;
    return {
      has: (mediaType, tmdbId) => watchlistState.keys.has(keyOf(mediaType, tmdbId)),
      isBusy: (mediaType, tmdbId) => busyWatchlistKeys.has(keyOf(mediaType, tmdbId)),
      toggle: async (mediaType, tmdbId, title): Promise<void> => {
        if (!csrfToken) return;
        const key = keyOf(mediaType, tmdbId);
        const adding = !watchlistState.keys.has(key);
        const clean = title?.trim().slice(0, 300);
        setBusyWatchlistKeys((prev) => new Set(prev).add(key));
        try {
          if (adding) {
            await addToWatchlist(
              { tmdbId, mediaType, ...(clean ? { title: clean } : {}) },
              csrfToken,
            );
          } else {
            await removeFromWatchlist(mediaType, tmdbId, csrfToken);
          }
          setWatchlistState((prev) => {
            const nextKeys = new Set(prev.keys);
            if (adding) nextKeys.add(key);
            else nextKeys.delete(key);
            return { ...prev, keys: nextKeys };
          });
          await loadWatchlist(true);
        } finally {
          setBusyWatchlistKeys((prev) => {
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        }
      },
    };
  }, [watchlistState.keys, busyWatchlistKeys, csrfToken, loadWatchlist]);

  const savedKeySet = useMemo(
    () => new Set(savedItems.map((entry) => savedKey(entry.kind, entry.itemId))),
    [savedItems],
  );

  const savedApi = useMemo<SavedItemsApi>(() => {
    const isSaved = (kind: string, itemId: string): boolean =>
      savedKeySet.has(savedKey(kind, itemId));
    const isBusy = (kind: string, itemId: string): boolean =>
      busySavedKeys.has(savedKey(kind, itemId));

    const runWithBusy = async (key: string, fn: () => Promise<SavedItem[]>): Promise<void> => {
      setBusySavedKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      try {
        const updated = await fn();
        savedSeqRef.current += 1;
        setSavedItems(updated);
        setSavedLoadError(null);
      } finally {
        setBusySavedKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    };

    return {
      items: savedItems,
      loadError: savedLoadError,
      reload: reloadSaved,
      isSaved,
      isBusy,
      toggle: async (request: SaveItemRequest): Promise<void> => {
        if (!csrfToken) return;
        const key = savedKey(request.kind, request.itemId);
        await runWithBusy(key, () =>
          savedKeySet.has(key)
            ? deleteSavedItem(request.kind, request.itemId, csrfToken)
            : saveItem(request, csrfToken),
        );
      },
      remove: async (kind: string, itemId: string): Promise<void> => {
        if (!csrfToken) return;
        const key = savedKey(kind, itemId);
        await runWithBusy(key, () => deleteSavedItem(kind, itemId, csrfToken));
      },
    };
  }, [savedItems, savedKeySet, busySavedKeys, csrfToken, savedLoadError, reloadSaved]);

  const ereadersApi = useMemo<EreadersApi>(
    () => ({
      smtpConfigured: ereaderState.smtpConfigured,
      devices: ereaderState.devices,
      reload: reloadEreaders,
      send: async (
        bookId: number,
        input: SendBookToEreaderRequest,
      ): Promise<SendBookToEreaderResponse> => {
        if (!csrfToken) {
          throw new Error('Session CSRF token missing. Please refresh.');
        }
        return sendBookToEreader(bookId, input, csrfToken);
      },
    }),
    [ereaderState, reloadEreaders, csrfToken],
  );

  const quotasApi = useMemo<QuotaLookup>(
    () => buildQuotaLookup(quotaGroups, refreshQuotas),
    [quotaGroups, refreshQuotas],
  );

  const openReportIssueWithCsrf = useCallback(
    (
      descriptor: ReportIssueDescriptor,
      onSubmitted?: () => void,
      csrfOverride?: string | null,
    ): void => {
      setReportModal({
        descriptor,
        ...(onSubmitted ? { onSubmitted } : {}),
        ...(csrfOverride !== undefined ? { csrfOverride } : {}),
      });
    },
    [],
  );

  const openReportIssue = useCallback(
    (descriptor: ReportIssueDescriptor, onSubmitted?: () => void): void => {
      openReportIssueWithCsrf(descriptor, onSubmitted);
    },
    [openReportIssueWithCsrf],
  );

  const effectiveUsername = userId === null ? null : username;

  const context = useMemo<TitleActionContext>(
    () => ({
      csrfToken,
      userId,
      ...(effectiveUsername !== undefined ? { username: effectiveUsername } : {}),
      isAdmin,
      featureAvailable,
      saved: savedApi,
      ereaders: ereadersApi,
      quotas: quotasApi,
      issueProviders,
      mediaBackend: loadedMediaBackend,
      titleLinks: titleLinksApi,
      watchlist: watchlistApi,
      openDetail,
      navigate,
      toast,
      openReportIssue,
    }),
    [
      csrfToken,
      userId,
      effectiveUsername,
      isAdmin,
      featureAvailable,
      savedApi,
      ereadersApi,
      quotasApi,
      issueProviders,
      loadedMediaBackend,
      titleLinksApi,
      watchlistApi,
      openDetail,
      navigate,
      toast,
      openReportIssue,
    ],
  );

  const store = useMemo<TitleActionsStore>(
    () => ({
      registry,
      context,
      openReportIssueWithCsrf,
      reloadEreaders,
      reloadEreadersIfStale,
      applyEreaderSettings,
      watchlist: watchlistState,
      reloadWatchlist,
    }),
    [
      registry,
      context,
      openReportIssueWithCsrf,
      reloadEreaders,
      reloadEreadersIfStale,
      applyEreaderSettings,
      watchlistState,
      reloadWatchlist,
    ],
  );

  const modalCsrf = reportModal?.csrfOverride ?? csrfToken;

  return (
    <TitleActionsReactContext.Provider value={store}>
      <SavedItemsContext.Provider value={savedApi}>{children}</SavedItemsContext.Provider>
      <ReportIssueModal
        open={reportModal !== null}
        descriptor={reportModal?.descriptor ?? null}
        {...(issueProviders.length > 0 ? { providers: issueProviders } : {})}
        csrfToken={modalCsrf}
        onClose={() => setReportModal(null)}
        {...(reportModal?.onSubmitted ? { onSubmitted: reportModal.onSubmitted } : {})}
      />
    </TitleActionsReactContext.Provider>
  );
}

export interface ResolvedTitleActions {
  readonly items: readonly TitleActionItem[];
  readonly context: TitleActionContext;
  /** Local fallback report modal state used only when no `TitleActionsProvider` is mounted. */
  readonly fallbackReportModal: {
    readonly descriptor: ReportIssueDescriptor | null;
    readonly csrfToken: string | null;
    readonly onSubmitted?: () => void;
    readonly close: () => void;
  };
}

/**
 * Internal hook shared by the action renderers.
 * Works both inside `TitleActionsProvider` and standalone (falling back to the default
 * registry + ambient `FeaturesProvider` and `ToastProvider` + local `ReportIssueModal` state).
 */
export function useResolvedTitleActions(
  target: TitleActionTarget,
  surface: TitleActionSurface,
  overrides?: TitleActionContextOverrides,
): ResolvedTitleActions {
  const store = useContext(TitleActionsReactContext);
  const ambientFeatureAvailable = useFeatureChecker();
  const ambientToast = useToast();
  const [localReport, setLocalReport] = useState<{
    readonly descriptor: ReportIssueDescriptor;
    readonly onSubmitted?: () => void;
  } | null>(null);

  const overrideCsrf = overrides?.csrfToken;
  const onIssueReported = overrides?.onIssueReported;

  const effectiveContext = useMemo<TitleActionContext>(() => {
    if (store !== null) {
      const resolvedCsrf = overrideCsrf ?? store.context.csrfToken;
      const openReportIssue = (
        descriptor: ReportIssueDescriptor,
        onSubmitted?: () => void,
      ): void => {
        const combinedOnSubmitted =
          onSubmitted || onIssueReported
            ? () => {
                onSubmitted?.();
                onIssueReported?.();
              }
            : undefined;
        store.openReportIssueWithCsrf(descriptor, combinedOnSubmitted, resolvedCsrf);
      };
      if (resolvedCsrf === store.context.csrfToken && onIssueReported === undefined) {
        return store.context;
      }
      return {
        ...store.context,
        csrfToken: resolvedCsrf,
        openReportIssue,
      };
    }

    return {
      csrfToken: overrideCsrf ?? null,
      userId: null,
      isAdmin: false,
      featureAvailable: ambientFeatureAvailable,
      saved: EMPTY_SAVED_API,
      ereaders: EMPTY_EREADERS_API,
      quotas: EMPTY_QUOTAS,
      issueProviders: [],
      mediaBackend: null,
      titleLinks: EMPTY_TITLE_LINKS,
      watchlist: EMPTY_WATCHLIST,
      openDetail: noop,
      navigate: noop,
      toast: ambientToast,
      openReportIssue: (descriptor: ReportIssueDescriptor, onSubmitted?: () => void) => {
        const combinedOnSubmitted =
          onSubmitted || onIssueReported
            ? () => {
                onSubmitted?.();
                onIssueReported?.();
              }
            : undefined;
        setLocalReport({
          descriptor,
          ...(combinedOnSubmitted ? { onSubmitted: combinedOnSubmitted } : {}),
        });
      },
    };
  }, [store, overrideCsrf, onIssueReported, ambientFeatureAvailable, ambientToast]);

  const registry = store?.registry ?? DEFAULT_TITLE_ACTION_REGISTRY;
  const items = useMemo(
    () => registry.resolve(target, surface, effectiveContext),
    [registry, target, surface, effectiveContext],
  );

  useEffect(() => {
    if (surface === 'window' && store !== null) {
      store.reloadEreadersIfStale();
    }
  }, [surface, store, target.kind, target.id]);

  const closeFallback = useCallback(() => setLocalReport(null), []);

  return {
    items,
    context: effectiveContext,
    fallbackReportModal: {
      descriptor: store === null ? (localReport?.descriptor ?? null) : null,
      csrfToken: effectiveContext.csrfToken,
      ...(localReport?.onSubmitted ? { onSubmitted: localReport.onSubmitted } : {}),
      close: closeFallback,
    },
  };
}

/** Resolves all visible title actions for `target` on `surface` using the shared registry. */
export function useTitleActions(
  target: TitleActionTarget,
  surface: TitleActionSurface,
  overrides?: TitleActionContextOverrides,
): readonly TitleActionItem[] {
  return useResolvedTitleActions(target, surface, overrides).items;
}

/**
 * App-level title-window opener from `TitleActionsProvider`, or `null` outside the provider
 * or when no `openDetail` handler was passed.
 */
export function useOpenTitleDetail(): ((ref: DetailRef, extras?: DetailOpenExtras) => void) | null {
  const store = useContext(TitleActionsReactContext);
  if (store === null || store.context.openDetail === noop) {
    return null;
  }
  return store.context.openDetail;
}

/** The viewer's request quotas, or an empty lookup outside `TitleActionsProvider`. */
export function useQuotaLookup(): QuotaLookup {
  const store = useContext(TitleActionsReactContext);
  return store?.context.quotas ?? EMPTY_QUOTAS;
}

/** The active media backend (capabilities, id, label), or null outside `TitleActionsProvider`. */
export function useMediaBackend(): MediaBackendInfo | null {
  const store = useContext(TitleActionsReactContext);
  return store?.context.mediaBackend ?? null;
}

export interface SharedEreadersState {
  readonly smtpConfigured: boolean;
  readonly devices: readonly EreaderDevice[];
  readonly reload: () => Promise<void>;
  readonly applySettings: (settings: EreaderSettingsResponse) => void;
}

/**
 * Shared e-reader state owned by `TitleActionsProvider`, or `null` outside the provider.
 * Used by `useAccount` so Account › e-Readers and title windows read/write ONE state.
 */
export function useSharedEreaders(): SharedEreadersState | null {
  const store = useContext(TitleActionsReactContext);
  return useMemo(() => {
    if (store === null) {
      return null;
    }
    return {
      smtpConfigured: store.context.ereaders.smtpConfigured,
      devices: store.context.ereaders.devices,
      reload: store.reloadEreaders,
      applySettings: store.applyEreaderSettings,
    };
  }, [store]);
}

export interface SharedWatchlistState {
  readonly items: readonly SeerrMediaItem[];
  readonly provider: WatchlistResponse['provider'] | null;
  readonly relink: WatchlistResponse['relink'];
  readonly loaded: boolean;
  readonly reload: () => Promise<void>;
}

/**
 * Shared watchlist state owned by `TitleActionsProvider`, or `null` outside the provider.
 * Used by `useWatchlistRow` so Discover and title windows read/write ONE state.
 */
export function useSharedWatchlist(): SharedWatchlistState | null {
  const store = useContext(TitleActionsReactContext);
  return useMemo(() => {
    if (store === null) {
      return null;
    }
    return {
      items: store.watchlist.items,
      provider: store.watchlist.provider,
      relink: store.watchlist.relink,
      loaded: store.watchlist.loaded,
      reload: store.reloadWatchlist,
    };
  }, [store]);
}
