import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type {
  CreateMusicRequest,
  FavoriteArtist,
  LibraryFormatItem,
  MusicDiscoveryItem,
  MusicDiscoveryRow,
  MusicForMeSetup,
} from '@homelobby/shared';
import { FEATURE_IDS } from '@homelobby/shared';
import { FeedRowFrame, useToast } from '../../components/ui';
import { formatRoute, parseRoute, subscribe } from '../../navigation';
import { MusicTasteMapView } from '../../components/music/tasteMap/MusicTasteMapSection';
import {
  resolveMusicViewMode,
  type MusicViewMode,
} from '../../components/music/tasteMap/musicViewMode';
import {
  MusicCoverCard,
  SeeMoreCard,
  musicFeedbackName,
  resolveMusicDetailTarget,
} from '../../components/media';
import {
  appendRowPage,
  MUSIC_ROW_PAGE_SIZE,
  type MusicRowPagingState,
} from '../../components/views/musicRowPaging';
import { fetchFavoriteArtists, skipMusicOnboarding } from '../../services/accountApi';
import { fetchTasteMap } from '../../services/musicTasteApi';
import { runWhenIdle, tasteMapCache } from '../../components/music/tasteMap/tasteMapCache';
import { useDiscoverEvents } from '../../hooks/useDiscoverEvents';
import { useTasteSources } from '../../hooks/useTasteSources';
import { useTasteHidden } from '../../components/music/tasteHiddenStore';
import { PickArtistsBanner } from '../../components/music/PickArtistsBanner';
import type { PickStep } from '../../components/music/artistPickerFlow';
import {
  bannerArtUrls,
  feedbackArtistName,
  feedbackEvent,
  isArtistCard,
  musicSetupBanner,
  runMusicTasteFeedback,
  withoutHiddenArtists,
  type CardFeedbackKind,
  type MusicCardTaste,
} from './musicTaste';
import { LISTENBRAINZ_HISTORY_NUDGE } from '../../components/music/TasteSetupLine';
import { useLibraryFormats, type LibraryFormatsLookup } from '../../hooks/useLibraryFormats';
import {
  fetchMusicForMe,
  fetchMusicForMeRowPage,
  refreshMusicForMe,
} from '../../services/trackseerrApi';
import { registerOnboardingFlow } from '../../onboarding';
import { useFeatureAvailable } from '../../features';
import {
  NothingMatches,
  activeGenre,
  collectGenres,
  filterRows,
  genreGroup,
  matchesGenre,
  matchesSource,
  sourceGroup,
  useFeedFilters,
  type FeedFilterOption,
  type FeedFilters,
  type FeedEye,
  type FeedSource,
} from '../feedFilters';
import type {
  DiscoverLoadStep,
  FilterViewContext,
  UnifiedRowEntry,
  UnifiedRowsActions,
} from './types';

type MusicForMeResult = Awaited<ReturnType<typeof fetchMusicForMe>>;
type FavoriteArtistsResult = Awaited<ReturnType<typeof fetchFavoriteArtists>>;
type MusicDiscoverLoadResult = readonly [
  PromiseSettledResult<MusicForMeResult>,
  PromiseSettledResult<FavoriteArtistsResult>,
];

const ONBOARDING_DONE_KEY = 'homelobby:music-onboarding-done';
const onboardingDoneCache = new Map<string, boolean>();
const inflightOnboarding = new Map<string, Promise<boolean | null>>();

function onboardingUserKey(userId: number | null): string {
  return userId === null ? 'anon' : String(userId);
}

function onboardingStorageKey(userId: number | null): string {
  return `${ONBOARDING_DONE_KEY}:${onboardingUserKey(userId)}`;
}

export function readCachedMusicOnboardingDone(userId: number | null): boolean | null {
  const memKey = onboardingUserKey(userId);
  const inMem = onboardingDoneCache.get(memKey);
  if (inMem !== undefined) return inMem;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(onboardingStorageKey(userId));
    if (raw === '1') {
      onboardingDoneCache.set(memKey, true);
      return true;
    }
    if (raw === '0') {
      onboardingDoneCache.set(memKey, false);
      return false;
    }
    return null;
  } catch (err: unknown) {
    console.warn('Could not read music onboarding cache', err instanceof Error ? err.message : err);
    return null;
  }
}

function writeCachedMusicOnboardingDone(userId: number | null, done: boolean): void {
  onboardingDoneCache.set(onboardingUserKey(userId), done);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(onboardingStorageKey(userId), done ? '1' : '0');
  } catch (err: unknown) {
    console.warn('Could not write music onboarding cache', err instanceof Error ? err.message : err);
  }
}

/** Primes music onboarding completion status before Discover paints so the setup banner never shifts rows. */
export function prefetchMusicOnboarding(userId: number | null): Promise<boolean | null> {
  const memKey = onboardingUserKey(userId);
  const existing = onboardingDoneCache.get(memKey);
  if (existing !== undefined) return Promise.resolve(existing);
  const inflight = inflightOnboarding.get(memKey);
  if (inflight !== undefined) return inflight;
  const req = fetchFavoriteArtists()
    .then((res) => {
      writeCachedMusicOnboardingDone(userId, res.onboardingDone);
      return res.onboardingDone;
    })
    .catch((err: unknown) => {
      console.warn('Could not prefetch favourite artist state', err instanceof Error ? err.message : err);
      return null;
    })
    .finally(() => {
      if (inflightOnboarding.get(memKey) === req) {
        inflightOnboarding.delete(memKey);
      }
    });
  inflightOnboarding.set(memKey, req);
  return req;
}

/** Clears cached music onboarding state (call on sign-out, user switch, or in tests). */
export function clearMusicOnboardingCache(): void {
  onboardingDoneCache.clear();
  inflightOnboarding.clear();
}

/** Pure helper: marks matching items in music rows as requested in place without reloading the feed. */
export function patchMusicRowsRequested(
  rows: readonly MusicDiscoveryRow[],
  matches: (item: MusicDiscoveryItem) => boolean,
): MusicDiscoveryRow[] {
  let changed = false;
  const next = rows.map((row) => {
    let rowChanged = false;
    const items = row.items.map((item) => {
      if (!matches(item) || item.requestStatus === 'requested') {
        return item;
      }
      rowChanged = true;
      changed = true;
      return {
        ...item,
        requestStatus: 'requested',
        status: item.status ?? 'requested',
      };
    });
    return rowChanged ? { ...row, items } : row;
  });
  return changed ? next : [...rows];
}

/** The window a prefetch warms: the map's default. */
const TASTE_MAP_PREFETCH_WINDOW = '365d' as const;

/** Format id the server index reports for connected music libraries. */
export const MUSIC_FORMAT = 'music';

/**
 * What to ask the library index about a discovery item. Libraries are indexed per album, so a track
 * is asked about through its album. Null when there is nothing to ask (a track with no album title,
 * an item with no artist): such items count as not in the library.
 */
export function musicLibraryQuery(item: MusicDiscoveryItem): LibraryFormatItem | null {
  if (item.itemType === 'artist') {
    const name = musicFeedbackName(item);
    return name.length > 0 ? { title: name, kind: 'artist' } : null;
  }
  const title = (item.itemType === 'album' ? item.title : (item.album ?? '')).trim();
  if (title.length === 0 || item.artist.trim().length === 0) return null;
  return { title, authors: [item.artist] };
}

/** Whether a connected music library holds the item: its album, or for an artist any album of theirs. */
export function isInMusicLibrary(item: MusicDiscoveryItem, formats: LibraryFormatsLookup | undefined): boolean {
  const query = musicLibraryQuery(item);
  if (!formats || !query) return false;
  return formats.has(query.title, MUSIC_FORMAT, query.authors, query.kind);
}

export function buildMusicRows(
  topMusicRows: readonly MusicDiscoveryRow[],
  actions: Pick<UnifiedRowsActions, 'openMusicDetail' | 'setFilter' | 'loadMoreMusicRow'>,
  libraryFormats?: LibraryFormatsLookup,
  taste?: MusicCardTaste,
): UnifiedRowEntry[] {
  const { openMusicDetail, setFilter, loadMoreMusicRow } = actions;
  const entries: UnifiedRowEntry[] = [];

  for (const row of topMusicRows) {
    const key = `music-${row.key}`;
    entries.push({
      key,
      title: row.title,
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key={key}
          rowKey={key}
          title={row.title}
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="square"
          fullWidth
          onNearEnd={() => void loadMoreMusicRow(row.key)}
        >
          {row.items.map((item) => {
            const target = resolveMusicDetailTarget(item);
            return (
              <MusicCoverCard
                key={`${row.key}-${item.id}`}
                item={item}
                inLibrary={isInMusicLibrary(item, libraryFormats)}
                onOpenDetail={() => {
                  taste?.onOpen(row.key, item);
                  openMusicDetail(target.kind, target.id);
                }}
                onOpenArtist={(artistId) => openMusicDetail('artist', artistId)}
                cardRef={taste?.cardRef(row.key, item)}
                onFeedback={taste ? (kind, genre) => taste.onFeedback(row.key, item, kind, genre) : undefined}
              />
            );
          })}
          <SeeMoreCard
            variant="square"
            label="Browse music"
            subtitle="All For-Me picks"
            onClick={() => setFilter('music')}
          />
        </FeedRowFrame>
      ),
    });
  }

  return entries;
}

/** The Music tab's rows under its genre and source filters. */
export function filterMusicFeed(
  music: Pick<MusicDiscoverState, 'allMusicRows' | 'filters' | 'hasLibrary' | 'libraryFormats'>,
): {
  readonly options: FeedFilterOption[];
  readonly genre: string | null;
  readonly source: FeedSource;
  readonly rows: readonly MusicDiscoveryRow[];
  readonly matches: (item: MusicDiscoveryItem) => boolean;
} {
  const { allMusicRows, filters, hasLibrary, libraryFormats } = music;
  const options = collectGenres(
    allMusicRows.flatMap((row) => row.items),
    (item) => item.genres,
  );
  const genre = activeGenre(filters.genre, options);
  const source = hasLibrary ? filters.source : 'all';
  const matches = (item: MusicDiscoveryItem): boolean =>
    matchesGenre(item.genres, genre) && matchesSource(isInMusicLibrary(item, libraryFormats), source);
  const rows =
    genre === null && source === 'all' ? allMusicRows : filterRows(allMusicRows, matches);
  return { options, genre, source, rows, matches };
}

export interface ArtistPickerState {
  readonly open: boolean;
  readonly initial: FavoriteArtist[];
  readonly mode: 'onboarding' | 'edit';
  readonly initialStep: PickStep;
  readonly onClose: () => void;
  /** Artists were stored; the picker stays open for its next steps. */
  readonly onSaved: () => void;
  readonly onGenresSaved: () => void;
  readonly onFinished: (message: string) => void;
}

/** The Music tab's eye: nothing to offer while unconfigured or on the taste map. */
export function musicFeedEye(music: MusicDiscoverState, loading: boolean): FeedEye {
  if (loading || !music.configured || music.viewMode === 'map') return { loading, groups: [] };
  const feed = filterMusicFeed(music);
  return {
    loading,
    groups: [
      genreGroup(feed.options, feed.genre, music.filters.setGenre),
      music.hasLibrary ? sourceGroup(feed.source, music.filters.setSource) : null,
    ],
  };
}

/** A short status line under the feed banner, e.g. the effect of a "More like" tap. */
export interface MusicNotice {
  readonly message: string;
  readonly tone: 'ok' | 'error';
  readonly undo?: () => void;
}

const LB_PROMPT_DISMISSED_KEY = 'homelobby.discover.lbPromptDismissed';

const LEGACY_VIEW_KEY = 'homelobby.discover.music.view';

function lbPromptKey(userId: number | null): string {
  return `${LB_PROMPT_DISMISSED_KEY}.${userId ?? 'anon'}`;
}

function readLbDismissed(userId: number | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(lbPromptKey(userId)) === '1';
  } catch (err: unknown) {
    console.warn('Could not read the ListenBrainz prompt dismissal', err instanceof Error ? err.message : err);
    return false;
  }
}

export interface MusicDiscoverState {
  readonly load: DiscoverLoadStep<MusicDiscoverLoadResult>;
  readonly configured: boolean;
  readonly allMusicRows: MusicDiscoveryRow[];
  readonly filters: FeedFilters;
  /** A music library is connected, so picks can be split by what it holds. */
  readonly hasLibrary: boolean;
  readonly topMusicRows: MusicDiscoveryRow[];
  readonly loadMoreMusicRow: (key: string) => Promise<void>;
  readonly expandedMusicRow: MusicDiscoveryRow | null;
  readonly setExpandedMusicRowKey: (key: string | null) => void;
  readonly refreshingPicks: boolean;
  readonly handleRefreshPicks: () => Promise<void>;
  readonly onboardingRefreshKey: number;
  /** Always null (picks errors float as toasts); retained for backwards compatibility. */
  readonly picksErrorBanner: JSX.Element | null;
  readonly picker: ArtistPickerState;
  /** Which looked-up albums a connected music library already holds. */
  readonly libraryFormats: LibraryFormatsLookup;
  /** Card-level taste hooks (events, feedback menu); null when no taste source is available. */
  readonly taste: MusicCardTaste | null;
  /** Setup banner for the top of the feed; null when there is nothing to show. Transient notices are toasts. */
  readonly feedBanner: JSX.Element | null;
  /** Number of taste sources; the Map key needs at least one. */
  readonly tasteSourceCount: number;
  /** True once the taste source lookup finished. */
  readonly tasteReady: boolean;
  /** Rows, or Map while the Map key is on and a taste source exists. */
  readonly viewMode: MusicViewMode;
  readonly setViewMode: (mode: MusicViewMode) => void;
  /** Patches a requested music discovery item in place without triggering a full Discover reload. */
  readonly patchItemRequested: (item: MusicDiscoveryItem) => void;
  /** Patches items matching a custom music request in place without triggering a full Discover reload. */
  readonly patchCustomItemRequested: (input: CreateMusicRequest) => void;
  /** Patches items matching a detail modal target (album or artist) in place without a full Discover reload. */
  readonly patchDetailRequested: (kind: string, id: string) => void;
}

export function useMusicDiscover(
  csrfToken: string | null,
  userId: number | null = null,
  musicFilterActive: boolean = false,
  onOpenAccountMusic?: () => void,
): MusicDiscoverState {
  const toast = useToast();
  const [musicConfigured, setMusicConfigured] = useState<boolean>(false);
  const [musicRows, setMusicRows] = useState<MusicDiscoveryRow[]>([]);
  const musicRowsRef = useRef<MusicDiscoveryRow[]>([]);
  const musicPagingRef = useRef<Map<string, MusicRowPagingState>>(new Map());

  // Music filter expanded row + refresh picks
  const [expandedMusicRowKey, setExpandedMusicRowKey] = useState<string | null>(null);
  const filters = useFeedFilters();
  const hasLibrary = useFeatureAvailable(FEATURE_IDS.musicLibrary);
  const [refreshingPicks, setRefreshingPicks] = useState<boolean>(false);
  const [onboardingRefreshKey, setOnboardingRefreshKey] = useState<number>(0);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [pickerInitial, setPickerInitial] = useState<FavoriteArtist[]>([]);
  const [pickerMode, setPickerMode] = useState<'onboarding' | 'edit'>('edit');
  const [pickerStep, setPickerStep] = useState<PickStep>('artists');
  const pickerDirtyRef = useRef<boolean>(false);
  const [setup, setSetup] = useState<MusicForMeSetup | null>(null);
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(() =>
    readCachedMusicOnboardingDone(userId),
  );
  const [dismissingPicks, setDismissingPicks] = useState<boolean>(false);
  const [lbPromptDismissed, setLbPromptDismissed] = useState<boolean>(() => readLbDismissed(userId));
  const tasteSources = useTasteSources();
  const tasteAvailable = tasteSources.sourceId !== null;
  const { artists: hiddenArtists, genres: hiddenGenres } = useTasteHidden(userId, tasteAvailable);
  const [preferredView, setViewMode] = useState<MusicViewMode>('rows');
  const viewMode = resolveMusicViewMode(tasteSources.sources.length, preferredView, tasteSources.ready);
  // Music always opens on the rows: leaving the filter closes the map.
  useEffect(() => {
    if (!musicFilterActive) setViewMode('rows');
  }, [musicFilterActive]);
  // So does the header Music key tapped again, and opening one of Music's own pages.
  useEffect(() => {
    const currentRoute = (): string => formatRoute(parseRoute(window.location.hash));
    let last = currentRoute();
    const follow = (reselect: boolean): void => {
      const next = currentRoute();
      const route = parseRoute(next);
      if (route.filter === 'music' && (route.section !== undefined || (reselect && next === last))) {
        setViewMode('rows');
      }
      last = next;
    };
    // A tap on the key already lit is announced without the address changing; Back never is.
    const unsubscribe = subscribe(() => follow(true));
    const onPop = (): void => follow(false);
    window.addEventListener('popstate', onPop);
    return () => {
      unsubscribe();
      window.removeEventListener('popstate', onPop);
    };
  }, []);
  // Earlier builds remembered the chosen view; drop what they left behind.
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_VIEW_KEY);
    } catch (err: unknown) {
      console.warn('Could not clear the old Music view setting', err instanceof Error ? err.message : err);
    }
  }, []);
  const tasteSourceCount = tasteSources.sources.length;
  // Warm the map while the Music tab is open so the first Map tap is instant.
  useEffect(() => {
    if (!musicFilterActive || tasteSourceCount === 0 || userId === null) return undefined;
    if (tasteMapCache.peek(userId, TASTE_MAP_PREFETCH_WINDOW)) return undefined;
    return runWhenIdle(() => tasteMapCache.prefetch(userId, TASTE_MAP_PREFETCH_WINDOW, fetchTasteMap));
  }, [musicFilterActive, tasteSourceCount, userId]);
  const events = useDiscoverEvents(tasteSources.sourceId, csrfToken);

  const load = useMemo<DiscoverLoadStep<MusicDiscoverLoadResult>>(
    () => ({
      start: () => Promise.allSettled([fetchMusicForMe(), fetchFavoriteArtists()]),
      apply: (batchRes) => {
        if (batchRes.status !== 'fulfilled') {
          setMusicConfigured(false);
          setSetup(null);
          musicPagingRef.current.clear();
          setMusicRows([]);
          return;
        }
        const [musicRes, favRes] = batchRes.value;
        if (musicRes.status === 'fulfilled') {
          setMusicConfigured(musicRes.value.configured);
          setSetup(musicRes.value.setup);
          musicPagingRef.current.clear();
          setMusicRows(musicRes.value.rows);
        } else {
          setMusicConfigured(false);
          setSetup(null);
          musicPagingRef.current.clear();
          setMusicRows([]);
        }
        if (favRes.status === 'fulfilled') {
          writeCachedMusicOnboardingDone(userId, favRes.value.onboardingDone);
          setOnboardingDone(favRes.value.onboardingDone);
        }
      },
    }),
    [userId],
  );

  const handleRefreshPicks = useCallback(async (): Promise<void> => {
    if (!csrfToken) return;
    setRefreshingPicks(true);
    try {
      await refreshMusicForMe(csrfToken);
      const res = await fetchMusicForMe();
      setMusicConfigured(res.configured);
      setSetup(res.setup);
      musicPagingRef.current.clear();
      setMusicRows(res.rows);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Unable to refresh music picks.');
    } finally {
      setRefreshingPicks(false);
    }
  }, [csrfToken, toast]);

  const loadOnboardingState = useCallback((): void => {
    fetchFavoriteArtists()
      .then((res) => {
        writeCachedMusicOnboardingDone(userId, res.onboardingDone);
        setOnboardingDone(res.onboardingDone);
      })
      .catch((err: unknown) => {
        console.warn('Could not load favourite artist state', err instanceof Error ? err.message : err);
      });
  }, [userId]);

  useEffect(() => {
    setOnboardingDone(readCachedMusicOnboardingDone(userId));
  }, [userId]);

  useEffect(() => {
    if (tasteAvailable && onboardingDone === null) loadOnboardingState();
  }, [tasteAvailable, onboardingDone, loadOnboardingState]);

  const openPicker = useCallback(
    (mode: 'onboarding' | 'edit', step: PickStep): void => {
      fetchFavoriteArtists()
        .then((res) => {
          writeCachedMusicOnboardingDone(userId, res.onboardingDone);
          setOnboardingDone(res.onboardingDone);
          setPickerInitial(res.artists);
          setPickerMode(mode);
          setPickerStep(step);
          pickerDirtyRef.current = false;
          setPickerOpen(true);
        })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : 'Unable to load favourite artists.');
        });
    },
    [toast, userId],
  );

  const handleOpenPicker = useCallback((): void => openPicker('onboarding', 'artists'), [openPicker]);

  const handlePickerSaved = useCallback((): void => {
    pickerDirtyRef.current = true;
  }, []);
  const handleGenresSaved = useCallback((): void => {
    pickerDirtyRef.current = true;
  }, []);

  const handleClosePicker = useCallback((): void => {
    setPickerOpen(false);
    loadOnboardingState();
    if (pickerDirtyRef.current) {
      pickerDirtyRef.current = false;
      setOnboardingRefreshKey((key) => key + 1);
      void handleRefreshPicks();
    }
  }, [handleRefreshPicks, loadOnboardingState]);

  const showNotice = useCallback(
    (next: MusicNotice): void => {
      const options = next.undo ? { action: { label: 'Undo', onClick: next.undo } } : undefined;
      if (next.tone === 'error') {
        toast.error(next.message, options);
      } else {
        toast.success(next.message, options);
      }
    },
    [toast],
  );
  const handlePickerFinished = useCallback(
    (message: string): void => showNotice({ message, tone: 'ok' }),
    [showNotice],
  );

  const handleDismissPickBanner = useCallback(async (): Promise<void> => {
    if (!csrfToken) return;
    setDismissingPicks(true);
    try {
      const res = await skipMusicOnboarding(csrfToken);
      writeCachedMusicOnboardingDone(userId, res.onboardingDone);
      setOnboardingDone(res.onboardingDone);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Could not hide this');
    } finally {
      setDismissingPicks(false);
    }
  }, [csrfToken, toast, userId]);

  const dismissLbPrompt = useCallback((): void => {
    setLbPromptDismissed(true);
    try {
      window.localStorage.setItem(lbPromptKey(userId), '1');
    } catch (err: unknown) {
      console.warn('Could not remember the ListenBrainz prompt dismissal', err instanceof Error ? err.message : err);
    }
  }, [userId]);

  useEffect(() => {
    setLbPromptDismissed(readLbDismissed(userId));
  }, [userId]);

  const patchItemRequested = useCallback((target: MusicDiscoveryItem): void => {
    setMusicRows((prev) =>
      patchMusicRowsRequested(
        prev,
        (item) =>
          item.id === target.id ||
          (target.albumDiscoveryId != null && item.albumDiscoveryId === target.albumDiscoveryId) ||
          (target.itemType === 'artist' &&
            target.artistDiscoveryId != null &&
            item.artistDiscoveryId === target.artistDiscoveryId),
      ),
    );
  }, []);

  const patchCustomItemRequested = useCallback((input: CreateMusicRequest): void => {
    const artistLower = input.artist.trim().toLowerCase();
    const titleLower = (input.album ?? input.title).trim().toLowerCase();
    setMusicRows((prev) =>
      patchMusicRowsRequested(
        prev,
        (item) =>
          item.artist.trim().toLowerCase() === artistLower &&
          (item.title.trim().toLowerCase() === titleLower ||
            (item.album ?? '').trim().toLowerCase() === titleLower),
      ),
    );
  }, []);

  const patchDetailRequested = useCallback((kind: string, id: string): void => {
    setMusicRows((prev) =>
      patchMusicRowsRequested(prev, (item) => {
        if (item.id === id) return true;
        if (kind === 'album' && item.albumDiscoveryId === id) return true;
        if (kind === 'artist' && item.artistDiscoveryId === id) return true;
        return false;
      }),
    );
  }, []);

  const sendFeedback = useCallback(
    async (rowKey: string, item: MusicDiscoveryItem, kind: CardFeedbackKind, genre?: string): Promise<void> => {
      const name = feedbackArtistName(item);
      await runMusicTasteFeedback({
        kind,
        artistName: name,
        ...(genre !== undefined ? { genre } : {}),
        userId,
        csrfToken,
        toast,
        onBeforeSend: () => {
          const event = feedbackEvent(item, kind);
          if (event) events.report(rowKey, name, event);
        },
      });
    },
    [csrfToken, events, toast, userId],
  );

  const taste = useMemo<MusicCardTaste | null>(() => {
    if (!tasteAvailable) return null;
    return {
      cardRef: (rowKey, item) =>
        isArtistCard(item) ? events.trackCard(rowKey, feedbackArtistName(item)) : undefined,
      onOpen: (rowKey, item) => {
        if (isArtistCard(item)) events.report(rowKey, feedbackArtistName(item), 'opened');
      },
      onFeedback: (rowKey, item, kind, genre) => {
        void sendFeedback(rowKey, item, kind, genre);
      },
    };
  }, [tasteAvailable, events, sendFeedback]);

  useEffect(() => registerOnboardingFlow('music.artist-picker', handleOpenPicker), [handleOpenPicker]);

  const picksErrorBanner: JSX.Element | null = null;

  useEffect(() => {
    musicRowsRef.current = musicRows;
  }, [musicRows]);

  const loadMoreMusicRow = useCallback(async (key: string): Promise<void> => {
    const state = musicPagingRef.current.get(key);
    if (state && (state.loading || !state.hasMore)) return;
    const row = musicRowsRef.current.find((r) => r.key === key);
    if (!row) return;
    musicPagingRef.current.set(key, { loading: true, hasMore: true });
    try {
      const page = await fetchMusicForMeRowPage(key, row.items.length, MUSIC_ROW_PAGE_SIZE);
      setMusicRows((prev) => appendRowPage(prev, key, page));
      musicPagingRef.current.set(key, { loading: false, hasMore: page.hasMore });
    } catch (err: unknown) {
      console.warn('Unable to load more music picks for row', key, err);
      musicPagingRef.current.set(key, { loading: false, hasMore: false });
    }
  }, []);

  // Cards of artists the user just hid disappear from every row at once, before the server answers.
  const allMusicRows = useMemo(
    () =>
      musicConfigured
        ? withoutHiddenArtists(musicRows, hiddenArtists, hiddenGenres).filter((r) => r.items.length > 0)
        : [],
    [musicConfigured, musicRows, hiddenArtists, hiddenGenres],
  );
  const topMusicRows = useMemo(() => allMusicRows.slice(0, 2), [allMusicRows]);

  const expandedMusicRow = useMemo(
    () =>
      expandedMusicRowKey
        ? allMusicRows.find((r) => r.key === expandedMusicRowKey) ?? null
        : null,
    [allMusicRows, expandedMusicRowKey],
  );

  const lookupItems = useMemo(
    () =>
      allMusicRows.flatMap((row) =>
        row.items.map(musicLibraryQuery).filter((query) => query !== null),
      ),
    [allMusicRows],
  );
  const noLocalTitles = useMemo(() => ({}), []);
  const libraryFormats = useLibraryFormats({ titles: lookupItems, local: noLocalTitles });

  const setupBanner = musicSetupBanner({
    tasteAvailable,
    onboardingDone,
    setup,
    lbPromptDismissed,
  });
  const artUrls = useMemo(() => bannerArtUrls(allMusicRows), [allMusicRows]);
  const openListenBrainz = useCallback((): void => openPicker('edit', 'listenbrainz'), [openPicker]);

  const reservePickBanner = onboardingDone === false && (!musicConfigured || !tasteSources.ready);
  const feedBanner: JSX.Element | null =
    musicConfigured && setupBanner ? (
      <div className="space-y-3">
        {setupBanner.kind === 'pick' ? (
          <PickArtistsBanner
            onStart={handleOpenPicker}
            onDismiss={() => void handleDismissPickBanner()}
            isDismissing={dismissingPicks}
            artUrls={artUrls}
            {...(onOpenAccountMusic ? { onImportHistory: onOpenAccountMusic } : {})}
            {...(setupBanner.listenbrainz && setup
              ? { listenBrainz: { connected: setup.listenbrainzConnected, onSetup: openListenBrainz } }
              : {})}
          />
        ) : null}
        {setupBanner.kind === 'listenbrainz' ? (
          <PickArtistsBanner
            onDismiss={dismissLbPrompt}
            artUrls={artUrls}
            {...(onOpenAccountMusic ? { onImportHistory: onOpenAccountMusic } : {})}
            {...(setupBanner.hasListens ? { message: LISTENBRAINZ_HISTORY_NUDGE } : {})}
            listenBrainz={{ connected: false, onSetup: openListenBrainz }}
          />
        ) : null}
      </div>
    ) : reservePickBanner ? (
      <div
        aria-busy="true"
        aria-label="Loading music setup"
        className="min-h-[132px] animate-pulse rounded-card border border-line-subtle bg-card"
      />
    ) : null;

  return {
    load,
    configured: musicConfigured,
    allMusicRows,
    filters,
    hasLibrary,
    topMusicRows,
    loadMoreMusicRow,
    expandedMusicRow,
    setExpandedMusicRowKey,
    refreshingPicks,
    handleRefreshPicks,
    onboardingRefreshKey,
    picksErrorBanner,
    picker: {
      open: pickerOpen,
      initial: pickerInitial,
      mode: pickerMode,
      initialStep: pickerStep,
      onClose: handleClosePicker,
      onSaved: handlePickerSaved,
      onGenresSaved: handleGenresSaved,
      onFinished: handlePickerFinished,
    },
    libraryFormats,
    taste,
    feedBanner,
    tasteSourceCount: tasteSources.sources.length,
    tasteReady: tasteSources.ready,
    viewMode,
    setViewMode,
    patchItemRequested,
    patchCustomItemRequested,
    patchDetailRequested,
  };
}

export interface MusicFilterViewArgs extends FilterViewContext {
  readonly music: MusicDiscoverState;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly openMusicDetail: (kind: 'album' | 'artist', id: string) => void;
}

/** The Music filter tab body. */
export function renderMusicFilterView({
  music,
  csrfToken,
  userId,
  openMusicDetail,
  focusedKey,
  registerRowRef,
  renderFilteredRecent,
  extraRows,
  onboardingBanner,
}: MusicFilterViewArgs): JSX.Element {
  const {
    configured: musicConfigured,
    expandedMusicRow,
    setExpandedMusicRowKey,
    picksErrorBanner,
    handleRefreshPicks,
    refreshingPicks,
    allMusicRows,
    loadMoreMusicRow,
    libraryFormats,
    taste,
    feedBanner,
    viewMode,
  } = music;
  if (musicConfigured && viewMode === 'map') {
    return <MusicTasteMapView csrfToken={csrfToken} userId={userId} openMusicDetail={openMusicDetail} />;
  }
  const feed = filterMusicFeed(music);
  const expandedItems = expandedMusicRow?.items.filter(feed.matches) ?? [];
  const nothingMatches = <NothingMatches onClear={music.filters.clear} />;
  return (
    !musicConfigured ? (
      <div className="space-y-6 pb-6">
        {extraRows}
        <div className="rounded-card border border-line-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
          TrackSeerr music discovery is not configured.
        </div>
      </div>
    ) : expandedMusicRow ? (
      <div className="space-y-4 pb-6">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpandedMusicRowKey(null)}
            className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-ink/90"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Music Rows
          </button>
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink">
            {expandedMusicRow.title}
          </h2>
        </div>
        {expandedItems.length === 0 && nothingMatches}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {expandedItems.map((item) => {
            const target = resolveMusicDetailTarget(item);
            return (
              <MusicCoverCard
                key={`${expandedMusicRow.key}-${item.id}`}
                item={item}
                inLibrary={isInMusicLibrary(item, libraryFormats)}
                onOpenDetail={() => {
                  taste?.onOpen(expandedMusicRow.key, item);
                  openMusicDetail(target.kind, target.id);
                }}
                onOpenArtist={(artistId) => openMusicDetail('artist', artistId)}
                cardRef={taste?.cardRef(expandedMusicRow.key, item)}
                onFeedback={taste ? (kind, genre) => taste.onFeedback(expandedMusicRow.key, item, kind, genre) : undefined}
              />
            );
          })}
        </div>
      </div>
    ) : (
      <div className="space-y-6 pb-6">
        {picksErrorBanner}
        {feedBanner}
        {onboardingBanner}
        {renderFilteredRecent()}
        {extraRows}
        <div className="flex items-center justify-between gap-2">
          <p className="font-mono text-micro uppercase tracking-wider text-ink-secondary">
            Personalized TrackSeerr picks
          </p>
          <button
            type="button"
            onClick={() => void handleRefreshPicks()}
            disabled={refreshingPicks || !csrfToken}
            className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshingPicks ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh picks
          </button>
        </div>
        {allMusicRows.length > 0 && feed.rows.length === 0 && nothingMatches}
        {feed.rows.map((row) => {
          const rowKey = `music-tab-${row.key}`;
          return (
            <FeedRowFrame
              key={rowKey}
              rowKey={rowKey}
              title={row.title}
              isFocused={focusedKey === rowKey}
              registerRowRef={registerRowRef}
              cardDensity="square"
              fullWidth
              onNearEnd={() => void loadMoreMusicRow(row.key)}
            >
              {row.items.map((item) => {
                const target = resolveMusicDetailTarget(item);
                return (
                  <MusicCoverCard
                    key={`${row.key}-${item.id}`}
                    item={item}
                    inLibrary={isInMusicLibrary(item, libraryFormats)}
                    onOpenDetail={() => {
                      taste?.onOpen(row.key, item);
                      openMusicDetail(target.kind, target.id);
                    }}
                    onOpenArtist={(artistId) => openMusicDetail('artist', artistId)}
                    cardRef={taste?.cardRef(row.key, item)}
                    onFeedback={taste ? (kind, genre) => taste.onFeedback(row.key, item, kind, genre) : undefined}
                  />
                );
              })}
              <SeeMoreCard
                variant="square"
                label="See all"
                subtitle={`${row.items.length} picks`}
                onClick={() => setExpandedMusicRowKey(row.key)}
              />
            </FeedRowFrame>
          );
        })}
      </div>
    )
  );
}
