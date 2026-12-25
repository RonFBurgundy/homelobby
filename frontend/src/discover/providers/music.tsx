import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type {
  FavoriteArtist,
  MusicDiscoveryItem,
  MusicDiscoveryRow,
  MusicForMeSetup,
} from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import {
  MusicTasteMapView,
  readMusicViewPreference,
  resolveMusicViewMode,
  writeMusicViewPreference,
  type MusicViewMode,
} from '../../components/music';
import { MusicCoverCard, SeeMoreCard, capitalizeGenre, resolveMusicDetailTarget } from '../../components/media';
import {
  appendRowPage,
  MUSIC_ROW_PAGE_SIZE,
  type MusicRowPagingState,
} from '../../components/views/musicRowPaging';
import { fetchFavoriteArtists, skipMusicOnboarding } from '../../services/accountApi';
import { fetchTasteMap, sendTasteFeedback, undoTasteFeedback } from '../../services/musicTasteApi';
import { runWhenIdle, tasteMapCache } from '../../components/music/tasteMap/tasteMapCache';
import { useDiscoverEvents } from '../../hooks/useDiscoverEvents';
import { useTasteSources } from '../../hooks/useTasteSources';
import { tasteHiddenStore, useTasteHidden } from '../../components/music/tasteHiddenStore';
import { PickArtistsBanner } from '../../components/music/PickArtistsBanner';
import type { PickStep } from '../../components/music/artistPickerFlow';
import {
  bannerArtUrls,
  feedbackArtistName,
  feedbackEvent,
  feedbackToastMessage,
  isArtistCard,
  musicSetupBanner,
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
import type {
  DiscoverLoadStep,
  FilterViewContext,
  UnifiedRowEntry,
  UnifiedRowsActions,
} from './types';

type MusicForMeResult = Awaited<ReturnType<typeof fetchMusicForMe>>;

/** The window a prefetch warms: the map's default. */
const TASTE_MAP_PREFETCH_WINDOW = '365d' as const;

/** Format id the server index reports for connected music libraries. */
export const MUSIC_FORMAT = 'music';

/** An album whose title and artist a connected music library holds; other item kinds are not looked up. */
export function isInMusicLibrary(item: MusicDiscoveryItem, formats: LibraryFormatsLookup | undefined): boolean {
  if (!formats || item.itemType !== 'album' || item.artist.trim().length === 0) return false;
  return formats.has(item.title, MUSIC_FORMAT, [item.artist]);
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
                showRequestAction={false}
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
            label="Browse Music"
            subtitle="All For-Me picks"
            onClick={() => setFilter('music')}
          />
        </FeedRowFrame>
      ),
    });
  }

  return entries;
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

/** A short status line under the feed banner, e.g. the effect of a "More like" tap. */
export interface MusicNotice {
  readonly message: string;
  readonly tone: 'ok' | 'error';
  readonly undo?: () => void;
}

const NOTICE_MS = 8000;
const LB_PROMPT_DISMISSED_KEY = 'homelobby.discover.lbPromptDismissed';

function lbPromptKey(userId: number | null): string {
  return `${LB_PROMPT_DISMISSED_KEY}.${userId ?? 'anon'}`;
}

function readLbDismissed(userId: number | null): boolean {
  try {
    return window.localStorage.getItem(lbPromptKey(userId)) === '1';
  } catch (err: unknown) {
    console.warn('Could not read the ListenBrainz prompt dismissal', err instanceof Error ? err.message : err);
    return false;
  }
}

export interface MusicDiscoverState {
  readonly load: DiscoverLoadStep<MusicForMeResult>;
  readonly configured: boolean;
  readonly allMusicRows: MusicDiscoveryRow[];
  readonly topMusicRows: MusicDiscoveryRow[];
  readonly loadMoreMusicRow: (key: string) => Promise<void>;
  readonly expandedMusicRow: MusicDiscoveryRow | null;
  readonly setExpandedMusicRowKey: (key: string | null) => void;
  readonly refreshingPicks: boolean;
  readonly handleRefreshPicks: () => Promise<void>;
  readonly onboardingRefreshKey: number;
  readonly picksErrorBanner: JSX.Element | null;
  readonly picker: ArtistPickerState;
  /** Which looked-up albums a connected music library already holds. */
  readonly libraryFormats: LibraryFormatsLookup;
  /** Card-level taste hooks (events, feedback menu); null when no taste source is available. */
  readonly taste: MusicCardTaste | null;
  /** Setup banner and feedback notice for the top of the feed; null when there is nothing to show. */
  readonly feedBanner: JSX.Element | null;
  /** Number of taste sources; the Rows/Map switch needs at least one. */
  readonly tasteSourceCount: number;
  /** Rows, or Map when the saved choice is Map and a taste source exists. */
  readonly viewMode: MusicViewMode;
  readonly tuning: { readonly open: boolean; readonly setOpen: (open: boolean) => void };
  readonly setViewMode: (mode: MusicViewMode) => void;
}

export function useMusicDiscover(
  csrfToken: string | null,
  userId: number | null = null,
  musicFilterActive: boolean = false,
): MusicDiscoverState {
  const [musicConfigured, setMusicConfigured] = useState<boolean>(false);
  const [musicRows, setMusicRows] = useState<MusicDiscoveryRow[]>([]);
  const musicRowsRef = useRef<MusicDiscoveryRow[]>([]);
  const musicPagingRef = useRef<Map<string, MusicRowPagingState>>(new Map());

  // Music filter expanded row + refresh picks
  const [expandedMusicRowKey, setExpandedMusicRowKey] = useState<string | null>(null);
  const [refreshingPicks, setRefreshingPicks] = useState<boolean>(false);
  const [onboardingRefreshKey, setOnboardingRefreshKey] = useState<number>(0);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [pickerInitial, setPickerInitial] = useState<FavoriteArtist[]>([]);
  const [picksError, setPicksError] = useState<string | null>(null);
  const [pickerMode, setPickerMode] = useState<'onboarding' | 'edit'>('edit');
  const [pickerStep, setPickerStep] = useState<PickStep>('artists');
  const pickerDirtyRef = useRef<boolean>(false);
  const [setup, setSetup] = useState<MusicForMeSetup | null>(null);
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  const [dismissingPicks, setDismissingPicks] = useState<boolean>(false);
  const [lbPromptDismissed, setLbPromptDismissed] = useState<boolean>(() => readLbDismissed(userId));
  const [notice, setNotice] = useState<MusicNotice | null>(null);
  const tasteSources = useTasteSources();
  const tasteAvailable = tasteSources.sourceId !== null;
  const { artists: hiddenArtists, genres: hiddenGenres } = useTasteHidden(userId, tasteAvailable);
  const [tuningOpen, setTuningOpen] = useState<boolean>(false);
  const [preferredView, setPreferredView] = useState<MusicViewMode>(readMusicViewPreference);
  const viewMode = resolveMusicViewMode(tasteSources.sources.length, preferredView, tasteSources.ready);
  const setViewMode = useCallback((mode: MusicViewMode): void => {
    setPreferredView(mode);
    writeMusicViewPreference(mode);
  }, []);
  const tasteSourceCount = tasteSources.sources.length;
  // Warm the map while the Music tab is open so the first Map tap is instant.
  useEffect(() => {
    if (!musicFilterActive || tasteSourceCount === 0 || userId === null) return undefined;
    if (tasteMapCache.peek(userId, TASTE_MAP_PREFETCH_WINDOW)) return undefined;
    return runWhenIdle(() => tasteMapCache.prefetch(userId, TASTE_MAP_PREFETCH_WINDOW, fetchTasteMap));
  }, [musicFilterActive, tasteSourceCount, userId]);
  const events = useDiscoverEvents(tasteSources.sourceId, csrfToken);

  const load = useMemo<DiscoverLoadStep<MusicForMeResult>>(
    () => ({
      start: () => fetchMusicForMe(),
      apply: (musicRes) => {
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
      },
    }),
    [],
  );

  const handleRefreshPicks = useCallback(async (): Promise<void> => {
    if (!csrfToken) return;
    setRefreshingPicks(true);
    setPicksError(null);
    try {
      await refreshMusicForMe(csrfToken);
      const res = await fetchMusicForMe();
      setMusicConfigured(res.configured);
      setSetup(res.setup);
      musicPagingRef.current.clear();
      setMusicRows(res.rows);
    } catch (err: unknown) {
      setPicksError(err instanceof Error ? err.message : 'Unable to refresh music picks.');
    } finally {
      setRefreshingPicks(false);
    }
  }, [csrfToken]);

  const loadOnboardingState = useCallback((): void => {
    fetchFavoriteArtists()
      .then((res) => setOnboardingDone(res.onboardingDone))
      .catch((err: unknown) => {
        console.warn('Could not load favourite artist state', err instanceof Error ? err.message : err);
      });
  }, []);

  useEffect(() => {
    if (tasteAvailable) loadOnboardingState();
  }, [tasteAvailable, loadOnboardingState]);

  const openPicker = useCallback(
    (mode: 'onboarding' | 'edit', step: PickStep): void => {
      setPicksError(null);
      fetchFavoriteArtists()
        .then((res) => {
          setPickerInitial(res.artists);
          setPickerMode(mode);
          setPickerStep(step);
          pickerDirtyRef.current = false;
          setPickerOpen(true);
        })
        .catch((err: unknown) => {
          setPicksError(err instanceof Error ? err.message : 'Unable to load favourite artists.');
        });
    },
    [],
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

  const showNotice = useCallback((next: MusicNotice): void => setNotice(next), []);
  const handlePickerFinished = useCallback(
    (message: string): void => showNotice({ message, tone: 'ok' }),
    [showNotice],
  );

  const handleDismissPickBanner = useCallback(async (): Promise<void> => {
    if (!csrfToken) return;
    setDismissingPicks(true);
    try {
      const res = await skipMusicOnboarding(csrfToken);
      setOnboardingDone(res.onboardingDone);
    } catch (err: unknown) {
      setPicksError(err instanceof Error ? err.message : 'Could not hide this');
    } finally {
      setDismissingPicks(false);
    }
  }, [csrfToken]);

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

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const sendFeedback = useCallback(
    async (rowKey: string, item: MusicDiscoveryItem, kind: CardFeedbackKind, genre?: string): Promise<void> => {
      if (kind === 'hide_genre') {
        const genreName = (genre ?? '').trim();
        if (!genreName || !csrfToken) return;
        tasteHiddenStore.hide(userId, 'genre', genreName);
        try {
          await sendTasteFeedback({ kind, name: genreName }, csrfToken);
          showNotice({
            message: `Hidden ${capitalizeGenre(genreName)}`,
            tone: 'ok',
            undo: () => {
              undoTasteFeedback('hide_genre', genreName, csrfToken)
                .then(() => {
                  tasteHiddenStore.unhide(userId, 'genre', genreName);
                  showNotice({ message: `Restored ${capitalizeGenre(genreName)}`, tone: 'ok' });
                })
                .catch((err: unknown) => {
                  showNotice({ message: err instanceof Error ? err.message : 'Could not undo that', tone: 'error' });
                });
            },
          });
        } catch (err: unknown) {
          tasteHiddenStore.unhide(userId, 'genre', genreName);
          showNotice({ message: err instanceof Error ? err.message : 'Could not save that', tone: 'error' });
        }
        return;
      }
      const name = feedbackArtistName(item);
      if (!name || !csrfToken) return;
      const event = feedbackEvent(item, kind);
      if (event) events.report(rowKey, name, event);
      if (kind === 'hide_artist') tasteHiddenStore.hide(userId, 'artist', name);
      try {
        const res = await sendTasteFeedback({ kind, name }, csrfToken);
        const lower = name.toLowerCase();
        const stored = res.hiddenArtists.find((a) => a.name.trim().toLowerCase() === lower);
        showNotice({
          message: feedbackToastMessage(kind, name, res.effect),
          tone: 'ok',
          ...(kind === 'hide_artist' && stored
            ? {
                undo: () => {
                  undoTasteFeedback('hide_artist', stored.key, csrfToken)
                    .then(() => {
                      tasteHiddenStore.unhide(userId, 'artist', name);
                      showNotice({ message: `Restored ${name}`, tone: 'ok' });
                    })
                    .catch((err: unknown) => {
                      showNotice({
                        message: err instanceof Error ? err.message : 'Could not undo that',
                        tone: 'error',
                      });
                    });
                },
              }
            : {}),
        });
      } catch (err: unknown) {
        if (kind === 'hide_artist') tasteHiddenStore.unhide(userId, 'artist', name);
        showNotice({ message: err instanceof Error ? err.message : 'Could not save that', tone: 'error' });
      }
    },
    [csrfToken, events, showNotice, userId],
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

  const picksErrorBanner = picksError ? (
    <div
      role="alert"
      className="flex items-start justify-between gap-2 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
    >
      <span>{picksError}</span>
      <button
        type="button"
        onClick={() => setPicksError(null)}
        aria-label="Dismiss error"
        className="font-semibold underline"
      >
        Dismiss
      </button>
    </div>
  ) : null;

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
        row.items
          .filter((item) => item.itemType === 'album' && item.artist.trim().length > 0)
          .map((item) => ({ title: item.title, authors: [item.artist] })),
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

  const feedBanner: JSX.Element | null =
    musicConfigured && (setupBanner || notice) ? (
      <div className="space-y-3">
        {notice ? (
          <div
            role={notice.tone === 'error' ? 'alert' : 'status'}
            className={`flex items-start justify-between gap-2 rounded-[3px] border px-3 py-2 text-xs ${
              notice.tone === 'error'
                ? 'border-status-error/40 bg-status-error/10 text-status-error'
                : 'border-line-subtle bg-card text-neutral-200'
            }`}
          >
            <span className="min-w-0 break-words">{notice.message}</span>
            <span className="flex shrink-0 items-center gap-3">
              {notice.undo ? (
                <button
                  type="button"
                  onClick={() => {
                    notice.undo?.();
                  }}
                  className="inline-flex min-h-[44px] items-center font-semibold text-amber underline sm:min-h-0"
                >
                  Undo
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss"
                className="inline-flex min-h-[44px] items-center font-semibold underline sm:min-h-0"
              >
                Dismiss
              </button>
            </span>
          </div>
        ) : null}
        {setupBanner?.kind === 'pick' ? (
          <PickArtistsBanner
            onStart={handleOpenPicker}
            onDismiss={() => void handleDismissPickBanner()}
            isDismissing={dismissingPicks}
            artUrls={artUrls}
            {...(setupBanner.listenbrainz && setup
              ? { listenBrainz: { connected: setup.listenbrainzConnected, onSetup: openListenBrainz } }
              : {})}
          />
        ) : null}
        {setupBanner?.kind === 'listenbrainz' ? (
          <PickArtistsBanner
            onDismiss={dismissLbPrompt}
            artUrls={artUrls}
            {...(setupBanner.hasListens ? { message: LISTENBRAINZ_HISTORY_NUDGE } : {})}
            listenBrainz={{ connected: false, onSetup: openListenBrainz }}
          />
        ) : null}
      </div>
    ) : null;

  return {
    load,
    configured: musicConfigured,
    allMusicRows,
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
    viewMode,
    setViewMode,
    tuning: { open: tuningOpen, setOpen: setTuningOpen },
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
  return (
    !musicConfigured ? (
      <div className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center text-xs text-[var(--text-secondary)]">
        TrackSeerr music discovery is not configured.
      </div>
    ) : expandedMusicRow ? (
      <div className="space-y-4 pb-6">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpandedMusicRowKey(null)}
            className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-neutral-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Music Rows
          </button>
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-white">
            {expandedMusicRow.title}
          </h2>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {expandedMusicRow.items.map((item) => {
            const target = resolveMusicDetailTarget(item);
            return (
              <MusicCoverCard
                key={`${expandedMusicRow.key}-${item.id}`}
                item={item}
                showRequestAction={false}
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
        <div className="flex items-center justify-between gap-2">
          <p className="font-mono text-micro uppercase tracking-wider text-[var(--text-secondary)]">
            Personalized TrackSeerr Picks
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
            Refresh Picks
          </button>
        </div>
        {allMusicRows.map((row) => {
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
                    showRequestAction={false}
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
                label="See All"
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
