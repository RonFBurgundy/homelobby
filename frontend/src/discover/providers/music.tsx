import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type { FavoriteArtist, MusicDiscoveryItem, MusicDiscoveryRow } from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { MusicCoverCard, SeeMoreCard, resolveMusicDetailTarget } from '../../components/media';
import {
  appendRowPage,
  MUSIC_ROW_PAGE_SIZE,
  type MusicRowPagingState,
} from '../../components/views/musicRowPaging';
import { fetchFavoriteArtists } from '../../services/accountApi';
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
                onOpenDetail={() => openMusicDetail(target.kind, target.id)}
                onOpenArtist={(artistId) => openMusicDetail('artist', artistId)}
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
  readonly onClose: () => void;
  readonly onSaved: () => void;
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
}

export function useMusicDiscover(csrfToken: string | null): MusicDiscoverState {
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

  const load = useMemo<DiscoverLoadStep<MusicForMeResult>>(
    () => ({
      start: () => fetchMusicForMe(),
      apply: (musicRes) => {
        if (musicRes.status === 'fulfilled') {
          setMusicConfigured(musicRes.value.configured);
          musicPagingRef.current.clear();
          setMusicRows(musicRes.value.rows);
        } else {
          setMusicConfigured(false);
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
      musicPagingRef.current.clear();
      setMusicRows(res.rows);
    } catch (err: unknown) {
      setPicksError(err instanceof Error ? err.message : 'Unable to refresh music picks.');
    } finally {
      setRefreshingPicks(false);
    }
  }, [csrfToken]);

  const handleOpenPicker = useCallback((): void => {
    setPicksError(null);
    fetchFavoriteArtists()
      .then((res) => {
        setPickerInitial(res.artists);
        setPickerOpen(true);
      })
      .catch((err: unknown) => {
        setPicksError(err instanceof Error ? err.message : 'Unable to load favourite artists.');
      });
  }, []);

  const handlePickerSaved = useCallback((): void => {
    setPickerOpen(false);
    setOnboardingRefreshKey((key) => key + 1);
    void handleRefreshPicks();
  }, [handleRefreshPicks]);

  const handleClosePicker = useCallback((): void => setPickerOpen(false), []);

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

  const allMusicRows = useMemo(
    () => (musicConfigured ? musicRows.filter((r) => r.items.length > 0) : []),
    [musicConfigured, musicRows],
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
      onClose: handleClosePicker,
      onSaved: handlePickerSaved,
    },
    libraryFormats,
  };
}

export interface MusicFilterViewArgs extends FilterViewContext {
  readonly music: MusicDiscoverState;
  readonly csrfToken: string | null;
  readonly openMusicDetail: (kind: 'album' | 'artist', id: string) => void;
}

/** The Music filter tab body. */
export function renderMusicFilterView({
  music,
  csrfToken,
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
  } = music;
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
                onOpenDetail={() => openMusicDetail(target.kind, target.id)}
                onOpenArtist={(artistId) => openMusicDetail('artist', artistId)}
              />
            );
          })}
        </div>
      </div>
    ) : (
      <div className="space-y-6 pb-6">
        {picksErrorBanner}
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
                    onOpenDetail={() => openMusicDetail(target.kind, target.id)}
                    onOpenArtist={(artistId) => openMusicDetail('artist', artistId)}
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
