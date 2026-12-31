import { Fragment, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Compass,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  FEATURE_IDS,
  type CreateMusicRequest,
  type CreateMusicRequestResponse,
  type DiscoverLayoutRowPref,
  type MusicDiscoveryItem,
} from '@homelobby/shared';
import { useFocusedRow } from '../../hooks/useFocusedRow';
import { useUnifiedSearch } from '../../hooks/useUnifiedSearch';
import {
  BannerStack,
  DiscoverFooter,
  FeedRowFrame,
  OnboardingBanner,
  ToolRowContext,
  ViewOptionsButton,
  ViewOptionsGroup,
  ViewOptionsPills,
  ViewToolbar,
  type ViewOptionsState,
  useDensity,
  type FeedRowDensity,
  type ToolRow,
  type ToolRowRefresh,
} from '../ui';
import { keepInView } from '../../lib';
import { useFooterStats } from '../../hooks/useFooterStats';
import { postMusicRequest } from '../../services/api';
import { fetchDiscoverLayout, saveDiscoverLayout } from '../../services/accountApi';
import { placementForDiscoverFilter } from '../../onboarding';
import type { SearchDomainFilter } from './DiscoverSearchResults';
import { DiscoverCustomizeModal, type DiscoverRowOption } from './DiscoverCustomizeModal';
import { computeFilterRowKeys, RECENT_ROW_KEY } from '../../discover/activeRowKeys';
import { BOOKS_VIEW, MUSIC_VIEW } from '../../discover/defaultProviders';
import type { DiscoverFilter } from '../../discover/filters';
import { getDefaultDiscoverSections, type DiscoverSectionRegistry } from '../../discover/sections';
import type { PageContext } from '../../pages/types';
import { defineLoad } from '../../discover/registryTypes';
import { createPeerContext } from '../../discover/peers';
import {
  filterDiscoverRegistry,
  getDefaultDiscoverRegistry,
  type DiscoverRegistry,
} from '../../discover/registry';
import {
  computeRowSlots,
  planEmptyRowCollapse,
  readCachedRowSlots,
  writeCachedRowSlots,
  type CachedRowSlot,
  type ProviderDeclaredSlot,
  type RowRect,
  type RowSlotSpec,
} from '../../discover/rowSlots';
import {
  describeDiscoverTopics,
  searchLabelFor,
  searchPlaceholderFor,
} from '../../discover/topics';
import type {
  DiscoverFeedType,
  DiscoverFilterContext,
  DiscoverHostContext,
  DiscoverProviderInstance,
} from '../../discover/registryTypes';
import { FeedFilterGroups, feedEyeActiveCount, feedEyeState } from '../../discover/feedFilters';
import { concatRowGroups } from '../../discover/unifiedRows';
import type { RegisterRowRef, UnifiedRowEntry } from '../../discover/providers/types';
import {
  runThenNotifyRequested,
} from '../../hooks';
import {
  CollectionPageView,
  CollectionUnavailableView,
  getBrowseSource,
  type BrowseHost,
} from '../browse';
import { PageSkeleton } from '../layout';
import { UnifiedSearchPanel } from '../search';
import type { BrowseRef } from '../../navigation';
import { DetailHost, createDefaultDetailRegistry, useDetailHost, type DetailRef } from '../../detail';
import { requestDiscoveryMusicItem } from '../../detail/requestMusicItem';

export interface DiscoverViewProps {
  readonly active: boolean;
  readonly isAdmin: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly username?: string | null;
  readonly initialFilter?: DiscoverFilter;
  readonly onFilterChange?: (filter: DiscoverFilter) => void;
  /** What section pages render with; without it no section buttons are offered. */
  readonly pageContext?: PageContext;
  /** The open section of the active filter; an unknown id shows the feed. */
  readonly initialSection?: string;
  readonly onSectionChange?: (filter: DiscoverFilter, section: string | undefined) => void;
  /** Section pages per filter; defaults to the app-wide registry. */
  readonly sections?: DiscoverSectionRegistry;
  /** When set, the browse-collection page for this entity replaces the Discover feed. */
  readonly browse?: BrowseRef;
  readonly onNavigate: (tab: string) => void;
  /** Feature ids the server has configured; providers and filters needing others are left out. */
  readonly availableFeatures: ReadonlySet<string>;
  /**
   * Providers and filters to show; defaults to the app-wide registry. The set of providers left
   * after `availableFeatures` must not change while mounted: key the view on it.
   */
  readonly registry?: DiscoverRegistry;
}

const noop = (): void => undefined;
const SKELETON_CARD_COUNT = 8;
const ALL_TYPES_ID = 'all';

function FeedRowSkeleton({
  rowKey,
  title,
  density,
  registerRowRef,
}: {
  readonly rowKey: string;
  readonly title: string;
  readonly density: FeedRowDensity;
  readonly registerRowRef: RegisterRowRef;
}): JSX.Element {
  const compact = useDensity() === 'compact';
  return (
    <div aria-busy="true" data-row-skeleton={rowKey}>
      <FeedRowFrame
        rowKey={rowKey}
        title={title}
        isFocused={false}
        registerRowRef={registerRowRef}
        cardDensity={density}
        fullWidth
      >
        {Array.from({ length: SKELETON_CARD_COUNT }).map((_, idx) =>
          density === 'wide' ? (
            <div
              key={`${rowKey}-sk-${idx}`}
              className="aspect-[16/9] w-full animate-pulse rounded-card border border-line-subtle bg-card"
            />
          ) : (
            <div
              key={`${rowKey}-sk-${idx}`}
              className="flex flex-col overflow-hidden rounded-card border border-line-subtle bg-card"
            >
              <div
                className={`w-full animate-pulse bg-elevated ${
                  density === 'square' ? 'aspect-square' : 'aspect-[2/3]'
                }`}
              />
              <div className={`flex flex-1 flex-col gap-0.5 ${compact ? 'p-1.5' : 'p-2.5'}`}>
                <div className="text-xs font-semibold leading-snug">
                  <span className="block h-[2.75em] w-4/5 animate-pulse rounded-ctl bg-elevated" />
                </div>
                <div className="text-micro">
                  <span className="block h-[1.35em] w-1/2 animate-pulse rounded-ctl bg-elevated" />
                </div>
              </div>
            </div>
          ),
        )}
      </FeedRowFrame>
    </div>
  );
}

function inferRowDensity(
  key: string,
  declaredByKey: ReadonlyMap<string, ProviderDeclaredSlot>,
): FeedRowDensity {
  const declared = declaredByKey.get(key);
  if (declared) return declared.density;
  if (key.startsWith('music-')) return 'square';
  if (key.startsWith('browse_')) return 'wide';
  return 'poster';
}

function mergeDiscoverPrefs(
  available: readonly DiscoverRowOption[],
  saved: readonly DiscoverLayoutRowPref[],
): DiscoverLayoutRowPref[] {
  const availableKeys = new Set(available.map((r) => r.key));
  const seen = new Set<string>();
  const merged: DiscoverLayoutRowPref[] = [];

  for (const pref of saved) {
    if (availableKeys.has(pref.key) && !seen.has(pref.key)) {
      seen.add(pref.key);
      merged.push({ key: pref.key, hidden: pref.hidden });
    }
  }

  for (const row of available) {
    if (!seen.has(row.key)) {
      seen.add(row.key);
      merged.push({ key: row.key, hidden: false });
    }
  }

  return merged;
}

export function DiscoverView({
  active,
  isAdmin,
  csrfToken,
  userId,
  username,
  initialFilter = 'all',
  onFilterChange,
  browse,
  onNavigate,
  availableFeatures,
  registry: registryProp,
  pageContext,
  initialSection,
  onSectionChange,
  sections: sectionsProp,
}: DiscoverViewProps): JSX.Element {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputId = useId();

  const sourceRegistry = registryProp ?? getDefaultDiscoverRegistry();
  const registry = useMemo(
    () => filterDiscoverRegistry(sourceRegistry, availableFeatures),
    [sourceRegistry, availableFeatures],
  );
  const topics = describeDiscoverTopics(registry.filters());

  const [requestedFilter, setLocalFilter] = useState<DiscoverFilter>(initialFilter);
  // A filter id nobody registered shows the unified feed.
  const filter = registry.getFilter(requestedFilter) ? requestedFilter : 'all';
  const activeFilter = registry.getFilter(filter);
  // Controlled by the route when `onSectionChange` is given, local otherwise.
  const [localSection, setLocalSection] = useState<string | undefined>(initialSection);
  const requestedSection = onSectionChange ? initialSection : localSection;
  const sectionRegistry = sectionsProp ?? getDefaultDiscoverSections();
  const filterSections = pageContext ? sectionRegistry.forFilter(filter, availableFeatures) : [];
  const activeSection = filterSections.find((section) => section.id === requestedSection);
  const setSection = (next: string | undefined): void => {
    if (onSectionChange) {
      onSectionChange(filter, next);
    } else {
      setLocalSection(next);
    }
  };
  const setFilter = (next: DiscoverFilter): void => {
    setLocalSection(undefined);
    if (onFilterChange) {
      onFilterChange(next);
    } else {
      setLocalFilter(next);
    }
  };
  useEffect(() => {
    setLocalFilter(initialFilter);
  }, [initialFilter]);

  // The open section draws its tools in the tool row and lends it its Refresh.
  const [toolSlot, setToolSlot] = useState<HTMLDivElement | null>(null);
  const [sectionRefresh, setSectionRefresh] = useState<ToolRowRefresh | null>(null);
  const toolRow = useMemo<ToolRow>(
    () => ({ target: toolSlot, setRefresh: setSectionRefresh }),
    [toolSlot],
  );
  // A filter body draws its filters there too; Refresh stays the feed's.
  const filterToolRow = useMemo<ToolRow>(
    () => ({ target: toolSlot, setRefresh: () => undefined }),
    [toolSlot],
  );

  const [loading, setLoading] = useState<boolean>(active);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const freshRefreshRef = useRef<boolean>(false);
  const [cachedSlots, setCachedSlots] = useState<CachedRowSlot[]>(() => readCachedRowSlots(userId));
  const [settledProviders, setSettledProviders] = useState<ReadonlySet<string>>(() => new Set());
  const prevUserIdRef = useRef<number | null>(userId);
  const rowElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const displaySlotKeysRef = useRef<readonly string[]>([]);
  const displaySlotsRef = useRef<readonly RowSlotSpec[]>([]);

  useEffect(() => {
    if (prevUserIdRef.current !== userId) {
      prevUserIdRef.current = userId;
      setCachedSlots(readCachedRowSlots(userId));
      setSettledProviders(new Set());
    }
  }, [userId]);

  // Changing the domain filter tab resets the feed scroller to the top.
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [filter]);

  const footerStats = useFooterStats(active, userId, reloadTick);
  const safeFooterStats = Array.isArray(footerStats) ? footerStats : [];
  const footer = (
    <DiscoverFooter
      stats={safeFooterStats}
      loading={loading && safeFooterStats.length === 0 && availableFeatures.has(FEATURE_IDS.stats)}
    />
  );
  const [quickQuery, setQuickQuery] = useState<string>('');
  // The category chips in the results narrow only when clicked; changing page type resets them.
  const [searchDomainFilter, setSearchDomainFilter] = useState<SearchDomainFilter>('all');

  useEffect(() => {
    setSearchDomainFilter('all');
  }, [filter]);

  const search = useUnifiedSearch({
    query: quickQuery,
    enabled: active,
    available: availableFeatures,
  });

  const [savedLayout, setSavedLayout] = useState<DiscoverLayoutRowPref[]>([]);
  // What the unified feed is narrowed to: a view choice, never part of the saved layout.
  const [shownType, setShownType] = useState<string>(ALL_TYPES_ID);

  // Customize Rows Modal state
  const [customizeOpen, setCustomizeOpen] = useState<boolean>(false);
  const [draftPrefs, setDraftPrefs] = useState<DiscoverLayoutRowPref[]>([]);
  const [savingLayout, setSavingLayout] = useState<boolean>(false);
  const [layoutError, setLayoutError] = useState<string | null>(null);

  const [musicRequestingId, setMusicRequestingId] = useState<string | null>(null);

  const detailHost = useDetailHost();
  const { openDetail, closeDetail } = detailHost;

  // Every registered provider's hook runs here, every render, in registry order. The list
  // is fixed for the life of the view, so the hook order is stable.
  const hostCtx: DiscoverHostContext = {
    active,
    isAdmin,
    csrfToken,
    userId,
    ...(username !== undefined ? { username } : {}),
    reloadTick,
    filter,
    savedLayout,
    quickQuery,
    onNavigate,
    setFilter,
    openDetail,
    closeDetail,
    recentScopeFor: registry.recentScopeFor,
  };
  const providers = registry.providers();
  const instances: DiscoverProviderInstance[] = [];
  for (const provider of providers) {
    instances.push(provider.useProvider(hostCtx));
  }
  const instancesRef = useRef<readonly DiscoverProviderInstance[]>(instances);
  instancesRef.current = instances;
  // The type keys live in the site header, so providers hear of a tap through the filter itself.
  const selectedFilterRef = useRef<DiscoverFilter>(filter);
  useEffect(() => {
    if (selectedFilterRef.current === filter) return;
    selectedFilterRef.current = filter;
    for (const instance of instancesRef.current) {
      instance.onFilterSelect?.();
    }
  }, [filter]);
  const currentDetailRef = useRef<DetailRef | null>(detailHost.current?.ref ?? null);
  currentDetailRef.current = detailHost.current?.ref ?? null;
  const peerCtx = createPeerContext(hostCtx, providers, instances);

  // Without book/music services those providers are absent, so there is no view to read.
  const books = providers.some((provider) => provider.id === BOOKS_VIEW.id)
    ? peerCtx.view(BOOKS_VIEW)
    : null;
  const music = providers.some((provider) => provider.id === MUSIC_VIEW.id)
    ? peerCtx.view(MUSIC_VIEW)
    : null;
  const musicRef = useRef(music);
  musicRef.current = music;
  const bookDiscoverCanRequest = books?.bookDiscoverCanRequest ?? false;
  const filteredRecent = instances.find((instance) => instance.filteredRecent)?.filteredRecent;
  const showFilteredRecentRow = filteredRecent?.show ?? false;

  const markProviderSettled = useCallback((providerId: string): void => {
    const ownedKeys = displaySlotsRef.current
      .filter((slot) => slot.providerId === providerId)
      .map((slot) => slot.key);
    const applySettle = (): void => {
      setSettledProviders((prev) => {
        if (prev.has(providerId)) return prev;
        const next = new Set(prev);
        next.add(providerId);
        return next;
      });
    };

    const scroller = scrollContainerRef.current;
    if (!scroller || ownedKeys.length === 0) {
      applySettle();
      return;
    }

    const viewportRect = scroller.getBoundingClientRect();
    const viewport: RowRect = { top: viewportRect.top, bottom: viewportRect.bottom };
    const rects = new Map<string, RowRect>();
    for (const [key, el] of rowElementsRef.current.entries()) {
      const r = el.getBoundingClientRect();
      rects.set(key, { top: r.top, bottom: r.bottom });
    }
    const ownedSet = new Set(ownedKeys);
    let anchorKey: string | null = null;
    for (const key of ownedKeys) {
      const plan = planEmptyRowCollapse(key, displaySlotKeysRef.current, rects, viewport, ownedSet);
      if (plan.mode === 'anchored') {
        anchorKey = plan.anchorKey;
        break;
      }
    }

    if (anchorKey !== null) {
      const anchorEl = rowElementsRef.current.get(anchorKey) ?? null;
      keepInView(anchorEl, applySettle);
    } else {
      applySettle();
    }
  }, []);

  const markProviderSettledRef = useRef(markProviderSettled);
  markProviderSettledRef.current = markProviderSettled;

  useEffect(() => {
    if (!active) {
      return;
    }
    let cancelled = false;
    setLoading(true);

    // The saved layout rides the same batch; a failed layout fetch keeps the current one.
    const layoutLoad = defineLoad({
      start: () => fetchDiscoverLayout(),
      apply: (layoutRes) => {
        if (layoutRes.status === 'fulfilled') {
          setSavedLayout(layoutRes.value.rows);
        }
      },
    });
    const steps: ReadonlyArray<{ readonly providerId: string | null; readonly step: DiscoverProviderInstance['load'] }> = [
      ...instances.map((instance, index) => ({
        providerId: providers[index]?.id ?? null,
        step: instance.load,
      })),
      { providerId: null, step: layoutLoad },
    ];
    let remaining = steps.length;
    const settle = (): void => {
      remaining -= 1;
      if (remaining === 0 && !cancelled) {
        setLoading(false);
      }
    };
    const fresh = freshRefreshRef.current;
    freshRefreshRef.current = false;
    const loadOptions = fresh ? { fresh: true } : undefined;
    for (const { providerId, step } of steps) {
      step
        .start(loadOptions)
        .then(
          (value) => {
            if (!cancelled) {
              step.apply({ status: 'fulfilled', value });
              if (providerId !== null) markProviderSettledRef.current(providerId);
            }
          },
          (reason: unknown) => {
            if (!cancelled) {
              step.apply({ status: 'rejected', reason });
              if (providerId !== null) markProviderSettledRef.current(providerId);
            }
          },
        )
        .finally(settle);
    }

    return () => {
      cancelled = true;
    };
  }, [active, userId, reloadTick]);

  const handleRequestMusicItem = useCallback(
    async (item: MusicDiscoveryItem): Promise<CreateMusicRequestResponse> => {
      setMusicRequestingId(item.id);
      try {
        const res = await requestDiscoveryMusicItem(item, csrfToken);
        musicRef.current?.patchItemRequested(item);
        return res;
      } finally {
        setMusicRequestingId(null);
      }
    },
    [csrfToken],
  );

  const handleRequestCustomMusic = useCallback(
    async (input: CreateMusicRequest, key: string): Promise<CreateMusicRequestResponse | false> => {
      if (!csrfToken) return false;
      setMusicRequestingId(key);
      try {
        const res = await runThenNotifyRequested(
          () => postMusicRequest(input, csrfToken),
          input.artist,
        );
        musicRef.current?.patchCustomItemRequested(input);
        return res;
      } catch {
        return false;
      } finally {
        setMusicRequestingId(null);
      }
    },
    [csrfToken],
  );

  const onboardingBanner = (
    <OnboardingBanner
      placement={placementForDiscoverFilter(
        filter,
        (id) => registry.getFilter(id)?.hasOnboarding === true,
      )}
      csrfToken={csrfToken}
      refreshKey={instances.reduce((sum, instance) => sum + (instance.onboardingRefreshKey ?? 0), 0)}
    />
  );

  const clearBookRequestError = books?.clearBookRequestError ?? noop;
  const handleClearSearch = useCallback((): void => {
    setQuickQuery('');
    setSearchDomainFilter('all');
    clearBookRequestError();
  }, [clearBookRequestError]);

  const detailRegistry = useMemo(
    () =>
      createDefaultDetailRegistry({
        onChanged: () => {
          const ref = currentDetailRef.current;
          if (!ref) return;
          for (const instance of instancesRef.current) {
            instance.onItemChanged?.(ref);
          }
        },
        onCancelled: () => {
          const ref = currentDetailRef.current;
          if (!ref) return;
          for (const instance of instancesRef.current) {
            instance.onItemCancelled?.(ref);
          }
        },
        requestMusicItem: handleRequestMusicItem,
        requestCustomMusic: handleRequestCustomMusic,
        musicRequestingId,
        bookDiscoverCanRequest,
      }),
    [
      handleRequestMusicItem,
      handleRequestCustomMusic,
      musicRequestingId,
      bookDiscoverCanRequest,
    ],
  );

  const declaredSlots = useMemo<ProviderDeclaredSlot[]>(() => {
    const out: ProviderDeclaredSlot[] = [];
    for (const provider of providers) {
      if (!provider.declaredSlots) continue;
      const list =
        typeof provider.declaredSlots === 'function'
          ? provider.declaredSlots()
          : provider.declaredSlots;
      for (const slot of list) {
        out.push({ ...slot, providerId: provider.id });
      }
    }
    return out;
  }, [providers]);

  const declaredByKey = useMemo(
    () => new Map(declaredSlots.map((slot) => [slot.key, slot])),
    [declaredSlots],
  );
  const enabledProviderIds = useMemo(() => new Set(providers.map((p) => p.id)), [providers]);
  const providerOrder = useMemo(() => providers.map((p) => p.id), [providers]);

  const rowGroups = instances.map((instance, index) => ({
    providerId: providers[index]?.id ?? null,
    rows: instance.buildRows(peerCtx),
  }));
  const availableUnifiedRows: UnifiedRowEntry[] = concatRowGroups(
    rowGroups.map((group) => group.rows),
  );
  const rowProviderByKey = new Map<string, string | null>();
  for (const group of rowGroups) {
    for (const row of group.rows) {
      rowProviderByKey.set(row.key, group.providerId);
    }
  }
  const resolvedByKey = new Map(availableUnifiedRows.map((row) => [row.key, row]));

  const mergedPrefs = useMemo(
    () =>
      mergeDiscoverPrefs(
        availableUnifiedRows.map((r) => ({ key: r.key, title: r.title })),
        savedLayout,
      ),
    [availableUnifiedRows, savedLayout],
  );

  const visibleUnifiedRows = useMemo(() => {
    const byKey = new Map(availableUnifiedRows.map((r) => [r.key, r]));
    const ordered: UnifiedRowEntry[] = [];
    for (const pref of mergedPrefs) {
      if (pref.hidden) continue;
      const entry = byKey.get(pref.key);
      if (entry) {
        ordered.push(entry);
      }
    }
    return ordered;
  }, [availableUnifiedRows, mergedPrefs]);

  const orderedSlots = computeRowSlots({
    savedLayout,
    declaredSlots,
    cachedSlots,
    resolvedRows: availableUnifiedRows.map((row) => ({
      key: row.key,
      title: row.title,
      density: inferRowDensity(row.key, declaredByKey),
      providerId: rowProviderByKey.get(row.key) ?? null,
    })),
    enabledProviderIds,
    providerOrder,
  });

  // Render every resolved row in its slot position, plus skeletons for slots whose provider
  // has not settled yet during an active load.
  const displaySlots: RowSlotSpec[] = orderedSlots.filter((slot) => {
    if (resolvedByKey.has(slot.key)) return true;
    if (!active) return false;
    if (slot.providerId !== null) {
      return !settledProviders.has(slot.providerId);
    }
    return loading;
  });
  displaySlotsRef.current = displaySlots;
  displaySlotKeysRef.current = displaySlots.map((slot) => slot.key);

  const resolvedCacheEntries: CachedRowSlot[] = visibleUnifiedRows.map((row) => ({
    key: row.key,
    title: row.title,
    density: inferRowDensity(row.key, declaredByKey),
    providerId: rowProviderByKey.get(row.key) ?? null,
  }));
  const resolvedCacheSignature = resolvedCacheEntries
    .map((entry) => `${entry.key}:${entry.title}:${entry.density}:${entry.providerId ?? ''}`)
    .join('\n');

  useEffect(() => {
    if (!active || loading || resolvedCacheEntries.length === 0) return;
    writeCachedRowSlots(userId, resolvedCacheEntries);
  }, [active, loading, userId, resolvedCacheSignature]);

  // The kinds of content with a row in the feed, in provider order.
  const slotProviderIds = new Set(displaySlots.map((slot) => slot.providerId));
  const feedTypes = new Map<string, DiscoverFeedType>();
  for (const provider of providers) {
    if (provider.feedType && slotProviderIds.has(provider.id)) {
      feedTypes.set(provider.feedType.id, provider.feedType);
    }
  }
  const activeType = feedTypes.has(shownType) ? shownType : ALL_TYPES_ID;
  const isShownType = (providerId: string | null): boolean =>
    activeType === ALL_TYPES_ID ||
    providers.find((provider) => provider.id === providerId)?.feedType?.id === activeType;
  const shownSlots = displaySlots.filter((slot) => isShownType(slot.providerId));

  // Rows another provider shares with the active filter; hidden rows stay hidden there too.
  const activeFilterOwner = providers.find((p) => p.filters?.some((f) => f.id === filter))?.id;
  const sharedKeys = new Set(
    declaredSlots
      .filter((slot) => slot.providerId !== activeFilterOwner && slot.alsoOnFilters?.includes(filter))
      .map((slot) => slot.key),
  );
  const extraRowEntries = visibleUnifiedRows.filter((row) => sharedKeys.has(row.key));

  const rawRowKeys = computeFilterRowKeys({
    filter,
    visibleRowKeys: visibleUnifiedRows
      .map((r) => r.key)
      .filter((key) => isShownType(rowProviderByKey.get(key) ?? null)),
    showFilteredRecentRow,
    filterKeys: activeFilter?.activeRowKeys
      ? () => [
          ...extraRowEntries.map((row) => row.key),
          ...(activeFilter.activeRowKeys?.(peerCtx) ?? []),
        ]
      : undefined,
  });
  // Rows are rebuilt every render; keep the key list's identity while its content holds.
  const rowKeysSignature = rawRowKeys.join('\n');
  const activeRowKeys = useMemo(() => rawRowKeys, [rowKeysSignature]);

  const { focusedKey, registerRowRef } = useFocusedRow(activeRowKeys, {
    scrollContainerRef,
  });

  const registerFeedRowRef = useCallback(
    (key: string, el: HTMLElement | null): void => {
      if (el) {
        rowElementsRef.current.set(key, el);
      } else {
        rowElementsRef.current.delete(key);
      }
      registerRowRef(key, el);
    },
    [registerRowRef],
  );

  const handleOpenCustomize = useCallback((): void => {
    setDraftPrefs(mergedPrefs);
    setLayoutError(null);
    setCustomizeOpen(true);
  }, [mergedPrefs]);

  const handleMovePref = useCallback((index: number, direction: -1 | 1): void => {
    setDraftPrefs((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const current = next[index];
      const swapped = next[target];
      if (!current || !swapped) return prev;
      next[index] = swapped;
      next[target] = current;
      return next;
    });
  }, []);

  const handleTogglePrefHidden = useCallback((key: string): void => {
    setDraftPrefs((prev) =>
      prev.map((pref) => (pref.key === key ? { ...pref, hidden: !pref.hidden } : pref)),
    );
  }, []);

  const handleResetPrefs = useCallback((): void => {
    setDraftPrefs(availableUnifiedRows.map((r) => ({ key: r.key, hidden: false })));
  }, [availableUnifiedRows]);

  const handleSavePrefs = useCallback((): void => {
    if (!csrfToken) {
      setLayoutError('Session CSRF token missing. Please refresh.');
      return;
    }
    setSavingLayout(true);
    setLayoutError(null);
    void saveDiscoverLayout(draftPrefs, csrfToken)
      .then((res) => {
        setSavedLayout(res.rows);
        const nextSlots = computeRowSlots({
          savedLayout: res.rows,
          declaredSlots,
          cachedSlots,
          resolvedRows: availableUnifiedRows.map((row) => ({
            key: row.key,
            title: row.title,
            density: inferRowDensity(row.key, declaredByKey),
            providerId: rowProviderByKey.get(row.key) ?? null,
          })),
          enabledProviderIds,
          providerOrder,
        });
        setCachedSlots(nextSlots);
        writeCachedRowSlots(userId, nextSlots);
        setCustomizeOpen(false);
      })
      .catch((err: unknown) => {
        setLayoutError(err instanceof Error ? err.message : 'Failed to save Discover layout.');
      })
      .finally(() => {
        setSavingLayout(false);
      });
  }, [
    csrfToken,
    draftPrefs,
    declaredSlots,
    cachedSlots,
    availableUnifiedRows,
    declaredByKey,
    rowProviderByKey,
    enabledProviderIds,
    providerOrder,
    userId,
  ]);

  const anyConfigured = instances.some((instance) => instance.configured);

  const filterCtx: DiscoverFilterContext = {
    ...peerCtx,
    focusedKey,
    registerRowRef,
    hasFilteredRecent: showFilteredRecentRow,
    renderFilteredRecent: (isFocused = focusedKey === RECENT_ROW_KEY) =>
      filteredRecent?.show ? filteredRecent.render(isFocused, registerRowRef) : false,
    extraRows: extraRowEntries.map((row) => row.render(focusedKey === row.key, registerRowRef)),
    isSettled: (providerId) =>
      !enabledProviderIds.has(providerId) || settledProviders.has(providerId),
    onboardingBanner,
    footer,
  };

  const filterFooter = filter !== 'all' ? activeFilter?.footer?.(filterCtx) : null;
  const activeFooter = filterFooter ?? footer;

  // One key for every feed, so it never mounts or unmounts while data arrives. A typed search
  // ignores the feed's filters. A filter without `eye` draws its own, or has none.
  const isAllFeed = filter === 'all';
  const feedEye = !search.active && !activeSection && !isAllFeed ? activeFilter?.eye?.(filterCtx) : undefined;
  const showHostEye = search.active || (!activeSection && (isAllFeed || feedEye !== undefined));
  const hostEyeState: ViewOptionsState = search.active
    ? 'empty'
    : feedEye
      ? feedEyeState(feedEye)
      : loading && ![...enabledProviderIds].every((id) => settledProviders.has(id))
        ? 'loading'
        : 'ready';
  const hostEyeActiveCount = feedEye
    ? feedEyeActiveCount(feedEye)
    : activeType === ALL_TYPES_ID
      ? 0
      : 1;

  const shownRefresh = activeSection && !search.active ? sectionRefresh : null;

  const renderFilterBody = (): ReactNode =>
    activeFilter ? (
      <ToolRowContext.Provider value={filterToolRow}>
        {activeFilter.render(filterCtx)}
      </ToolRowContext.Provider>
    ) : null;

  const browseSource = browse ? getBrowseSource(browse.sourceId) : undefined;
  const browseHost: BrowseHost = {
    openDetail,
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {browse ? (
        browseSource ? (
          <CollectionPageView
            key={`${browse.sourceId}/${browse.entityId}`}
            source={browseSource}
            entityId={browse.entityId}
            host={browseHost}
          />
        ) : (
          <CollectionUnavailableView />
        )
      ) : (
      <>
      <ViewToolbar
        fill
        right={
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                search.submitNow();
              }}
              className="relative min-w-0 flex-1"
            >
              <label htmlFor={searchInputId} className="sr-only">
                {searchLabelFor(topics)}
              </label>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <input
                id={searchInputId}
                name="discover-quick-search"
                type="search"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder={
                  filter === 'all' ? 'Search everything…' : searchPlaceholderFor(activeFilter, topics)
                }
                className="h-8 w-full rounded-ctl border border-line bg-obsidian pl-8 pr-8 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
              />
              {quickQuery.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </form>
            {filterSections.map((section) => {
              const Icon = section.icon;
              // Typed search results cover the section, so its key is not lit then.
              const pressed = !search.active && activeSection?.id === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => {
                    const hasQuery = quickQuery.length > 0;
                    setQuickQuery('');
                    // With a query typed the tap means "show this page", never "close it".
                    setSection(!hasQuery && pressed ? undefined : section.id);
                  }}
                  aria-label={section.label}
                  aria-pressed={pressed}
                  title={section.label}
                  className={`tape-deck-btn inline-flex h-8 shrink-0 items-center justify-center px-2.5 ${
                    pressed ? 'is-active' : ''
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${pressed ? 'text-amber' : 'text-ink/70'}`}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
            {!search.active && (
              // A feed key tapped over an open section goes back to the feed to show its effect.
              <div
                role="presentation"
                className="contents"
                onClick={(event) => {
                  if (!activeSection || !(event.target instanceof Element)) return;
                  if (event.target.closest('button')) setSection(undefined);
                }}
              >
                {activeFilter?.toolbar?.(filterCtx)}
              </div>
            )}
            <div ref={setToolSlot} className="flex shrink-0 items-center gap-2 empty:hidden" />
            {/* The feed's eye. It sits here, not in the feed, to stay beside Refresh. */}
            {showHostEye && (
              <ViewOptionsButton label="Filters" state={hostEyeState} activeCount={hostEyeActiveCount}>
                {(close) =>
                  feedEye ? (
                    <FeedFilterGroups eye={feedEye} />
                  ) : (
                    <>
                      {feedTypes.size > 0 && (
                        <ViewOptionsGroup title="Show">
                          <ViewOptionsPills
                            ariaLabel="Show"
                            items={[{ id: ALL_TYPES_ID, label: 'All' }, ...feedTypes.values()]}
                            activeId={activeType}
                            onSelect={setShownType}
                          />
                        </ViewOptionsGroup>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          close();
                          handleOpenCustomize();
                        }}
                        className="tape-deck-btn inline-flex h-8 shrink-0 items-center justify-center px-3 text-micro text-ink/90"
                      >
                        Customize rows…
                      </button>
                    </>
                  )
                }
              </ViewOptionsButton>
            )}
          </>
        }
        onRefresh={
          shownRefresh
            ? shownRefresh.onRefresh
            : () => {
                freshRefreshRef.current = true;
                setReloadTick((t) => t + 1);
              }
        }
        refreshing={shownRefresh ? shownRefresh.refreshing : loading}
        refreshLabel={shownRefresh ? shownRefresh.label : 'Refresh discover feed'}
      />

      {/* Main Content */}
      {activeFilter?.ownsSearch && !activeSection && !search.active ? (
        renderFilterBody()
      ) : search.active ? (
        <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto pt-4 pr-1">
          <UnifiedSearchPanel
            query={quickQuery}
            available={availableFeatures}
            enabled={active}
            search={search}
            domainFilter={searchDomainFilter}
            {...(activeFilter?.searchDomain !== undefined
              ? { preferredDomain: activeFilter.searchDomain }
              : {})}
            preferLibrary={activeSection?.prefersLibrary === true}
            onChangeDomainFilter={setSearchDomainFilter}
            onClearSearch={handleClearSearch}
            scrollContainerRef={scrollContainerRef}
            openDetail={openDetail}
            onRequestMusicItem={async (item) => {
              await handleRequestMusicItem(item);
            }}
            musicRequestingId={musicRequestingId}
            {...(books
              ? {
                  onRequestBook: books.handleRequestBook,
                  requestingBookId: books.requestingBookId,
                  requestedBookIds: books.requestedBookIds,
                  bookRequestError: books.bookRequestError,
                }
              : {})}
            canRequest={csrfToken !== null}
          />
        </div>
      ) : activeSection && pageContext ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-4">
          <ToolRowContext.Provider value={toolRow}>
            <Suspense
              fallback={
                <>
                  {activeSection.hasFilters === true && (
                    <ViewToolbar filtersLabel="Filters" filtersState="loading" />
                  )}
                  <PageSkeleton />
                </>
              }
            >
              {activeSection.render(pageContext)}
            </Suspense>
          </ToolRowContext.Provider>
        </div>
      ) : filter !== 'all' && activeFilter?.fillsView?.(filterCtx) ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {renderFilterBody()}
          {activeFooter}
        </div>
      ) : (
        <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto pt-4 pr-1">
          {loading && !anyConfigured && displaySlots.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-secondary">
              <Loader2 className="h-6 w-6 animate-spin text-amber" aria-hidden="true" />
              <p className="font-mono text-xs uppercase tracking-wider">Loading Discover feed…</p>
            </div>
          ) : filter === 'all' ? (
            !anyConfigured && displaySlots.length === 0 ? (
              <div className="mx-auto my-10 max-w-lg rounded-card border border-line bg-surface p-6 text-center">
                <Compass className="mx-auto mb-3 h-8 w-8 text-amber" aria-hidden="true" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink">
                  Nothing to show yet
                </h2>
                <p className="mt-2 text-xs text-ink-secondary">
                  Your media services did not return anything. They may be offline or still starting.
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onNavigate('settings:connections')}
                    className="tape-deck-btn mt-4 px-4 py-2 text-xs text-amber"
                  >
                    Check connections
                  </button>
                )}
              </div>
            ) : displaySlots.length === 0 ? (
              <div className="rounded-card border border-line-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
                All Discover rows are hidden. Click{' '}
                <button
                  type="button"
                  onClick={handleOpenCustomize}
                  className="font-semibold text-amber underline"
                >
                  Customize
                </button>{' '}
                to restore rows.
              </div>
            ) : (
              <div className="space-y-8 pb-6">
                {instances.map((instance, index) => (
                  <Fragment key={providers[index]?.id ?? index}>{instance.banner}</Fragment>
                ))}
                <BannerStack csrfToken={csrfToken} />
                {onboardingBanner}
                {shownSlots.map((slot) => {
                  const entry = resolvedByKey.get(slot.key);
                  return entry ? (
                    entry.render(focusedKey === entry.key, registerFeedRowRef)
                  ) : (
                    <FeedRowSkeleton
                      key={slot.key}
                      rowKey={slot.key}
                      title={slot.title}
                      density={slot.density}
                      registerRowRef={registerFeedRowRef}
                    />
                  );
                })}
              </div>
            )
          ) : (
            renderFilterBody()
          )}
          {activeFooter}
        </div>
      )}
      </>
      )}

      {instances.map((instance, index) => (
        <Fragment key={providers[index]?.id ?? index}>{instance.overlay}</Fragment>
      ))}

      {/* Customize Rows Modal */}
      <DiscoverCustomizeModal
        open={customizeOpen}
        rows={availableUnifiedRows.map((r) => ({ key: r.key, title: r.title }))}
        draftPrefs={draftPrefs}
        saving={savingLayout}
        error={layoutError}
        onMove={handleMovePref}
        onToggleHidden={handleTogglePrefHidden}
        onReset={handleResetPrefs}
        onSave={handleSavePrefs}
        onClose={() => setCustomizeOpen(false)}
      />

      <DetailHost
        registry={detailRegistry}
        state={detailHost}
        csrfToken={csrfToken}
        isAdmin={isAdmin}
        onNavigate={onNavigate}
      />
    </div>
  );
}
