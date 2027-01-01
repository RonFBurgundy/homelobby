import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, BookOpen } from 'lucide-react';
import { FEATURE_IDS, type SavedItem } from '@homelobby/shared';
import { useOpenTitleDetail } from '../../actions';
import { SavedItemsContext } from '../../actions/savedContext';
import { seerrRef, type DetailRef } from '../../detail';
import {
  renderWatchlistRelinkNotice,
  useWatchlistRow,
  useWatchlistSignIn,
} from '../../discover/providers/watchlist';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { useFocusedRow } from '../../hooks/useFocusedRow';
import { messageOf } from '../../hooks/usePagedCatalog';
import { navigate } from '../../navigation';
import { fetchSavedItems } from '../../services/savedItemsApi';
import { MediaPosterCard, SeeMoreCard } from '../media';
import {
  ArtCard,
  FeedRowFrame,
  ViewOptionsGroup,
  ViewOptionsPills,
  ViewToolbar,
} from '../ui';
import { savedKindDef } from './saved/savedKinds';
import { SavedRowSourceSlot } from './saved/SavedRowSourceSlot';
import {
  listSavedRowSources,
  type SavedRowInput,
  type SavedRowSourceArgs,
  type SavedRowSourceResult,
} from './saved/savedRowSources';

export interface SavedViewProps {
  readonly userId: number | null;
  readonly csrfToken: string | null;
  readonly availableFeatures: ReadonlySet<string>;
}

const ALL_KINDS = 'all';
const WATCHLISTS = [
  { mediaType: 'movie', filterId: 'movies', title: 'Movies watchlist' },
  { mediaType: 'tv', filterId: 'tv', title: 'TV watchlist' },
] as const;

/** The saved items of every kind: the app-wide list when there is one, else its own fetch. */
function useAllSavedItems(userId: number | null): {
  readonly items: readonly SavedItem[];
  readonly error: string | null;
  readonly reload: () => Promise<void>;
} {
  const shared = useContext(SavedItemsContext);
  const sharedReload = shared?.reload;
  const hasShared = shared !== null;
  const [items, setItems] = useState<readonly SavedItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    if (hasShared) {
      await sharedReload?.();
      return;
    }
    if (userId === null) return;
    try {
      setItems(await fetchSavedItems());
      setError(null);
    } catch (err: unknown) {
      console.warn('[SavedView] Failed to load saved items:', err);
      setError(messageOf(err, 'Unable to load saved items.'));
    }
  }, [hasShared, sharedReload, userId]);

  return {
    items: shared?.items ?? items,
    error: shared ? (shared.loadError ?? null) : error,
    reload,
  };
}

/** Everything the viewer has put aside, one row per kind. */
export function SavedView({ userId, csrfToken, availableFeatures }: SavedViewProps): JSX.Element {
  const hasWatchlist = availableFeatures.has(FEATURE_IDS.moviesTv);
  const { items: savedItems, error: savedError, reload: reloadSaved } = useAllSavedItems(userId);
  const { load, watchlist, relink, loaded: watchlistLoaded } = useWatchlistRow();
  const openDetail = useOpenTitleDetail();
  const signInAgain = useWatchlistSignIn(csrfToken);
  const [refreshing, setRefreshing] = useState<boolean>(true);
  const [shown, setShown] = useState<string>(ALL_KINDS);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    setRefreshing(true);
    const watchlistLoad = async (): Promise<void> => {
      if (!hasWatchlist) return;
      const [result] = await Promise.allSettled([load.start()]);
      load.apply(result);
    };
    await Promise.all([reloadSaved(), watchlistLoad()]);
    setRefreshing(false);
  }, [hasWatchlist, load, reloadSaved]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openRef = useRef(openDetail);
  openRef.current = openDetail;
  const open = useCallback((ref: DetailRef): void => openRef.current?.(ref), []);

  const [sourceRefresh, setSourceRefresh] = useState<number>(0);
  const sourceArgs = useMemo<SavedRowSourceArgs>(
    () => ({ userId, csrfToken, refreshKey: sourceRefresh, openDetail: open, navigate }),
    [userId, csrfToken, sourceRefresh, open],
  );
  const [sourceResults, setSourceResults] = useState<ReadonlyMap<string, SavedRowSourceResult>>(
    new Map(),
  );
  const onSourceResult = useCallback((sourceId: string, result: SavedRowSourceResult): void => {
    setSourceResults((current) => new Map(current).set(sourceId, result));
  }, []);
  const sources = listSavedRowSources(availableFeatures);
  const results = sources.map((source) => sourceResults.get(source.id));
  const sourcesLoading = results.some((result) => result === undefined || result.loading);
  const busy = refreshing || sourcesLoading;

  const rows: SavedRowInput[] = [];
  for (const { mediaType, filterId, title } of hasWatchlist ? WATCHLISTS : []) {
    const items = watchlist.filter((item) => item.mediaType === mediaType);
    if (items.length === 0) continue;
    rows.push({
      id: `watchlist-${filterId}`,
      label: title,
      title,
      density: 'poster',
      seeAll: { filterId, sectionId: 'watchlist' },
      cards: items.map((item) => (
        <MediaPosterCard
          key={`${item.mediaType}-${item.id}`}
          item={item}
          onOpen={(selected) => open(seerrRef(selected.mediaType, selected.id))}
        />
      )),
    });
  }
  const kinds = [...new Set(savedItems.map((item) => item.kind))]
    .map(savedKindDef)
    .sort((a, b) => a.order - b.order || a.kind.localeCompare(b.kind));
  for (const def of kinds) {
    rows.push({
      id: `saved-${def.kind}`,
      label: def.label,
      title: def.title,
      density: def.shape,
      ...(def.collect ? { seeAll: def.collect } : {}),
      cards: savedItems
        .filter((item) => item.kind === def.kind)
        .map((item) => (
          <ArtCard
            key={item.itemId}
            aspect={def.shape === 'square' ? 'square' : 'book'}
            imageUrl={item.coverUrl}
            imageAlt={`Cover for ${item.title}`}
            placeholderIcon={<BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />}
            title={item.title}
            subtitle={item.authors.join(', ') || undefined}
            onOpen={() => open(def.ref(item))}
          />
        )),
    });
  }

  for (const result of results) rows.push(...(result?.rows ?? []));

  // A kind whose last item was removed leaves the filter showing everything again.
  const activeShown = rows.some((row) => row.id === shown) ? shown : ALL_KINDS;
  const shownRows = rows.filter((row) => activeShown === ALL_KINDS || row.id === activeShown);
  const { focusedKey, registerRowRef } = useFocusedRow(
    shownRows.map((row) => row.id),
    { scrollContainerRef: scrollerRef },
  );

  const sections = getDefaultDiscoverSections();
  const watchlistFailed = hasWatchlist && !watchlistLoaded && !refreshing;
  const errors = [
    ...(savedError ? [savedError] : []),
    ...new Set(results.flatMap((result) => (result?.error ? [result.error] : []))),
    ...(watchlistFailed ? ['Could not load your watchlist. Refresh to try again.'] : []),
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        onRefresh={() => {
          setSourceRefresh((n) => n + 1);
          void refresh();
        }}
        refreshing={busy}
        refreshLabel="Refresh saved"
        filtersLabel="Filters"
        filtersActiveCount={activeShown === ALL_KINDS ? 0 : 1}
        filtersState={rows.length > 0 ? 'ready' : busy ? 'loading' : 'empty'}
        filters={
          rows.length > 0 ? (
            <ViewOptionsGroup title="Show">
              <ViewOptionsPills
                ariaLabel="Show"
                items={[{ id: ALL_KINDS, label: 'All' }, ...rows]}
                activeId={activeShown}
                onSelect={setShown}
              />
            </ViewOptionsGroup>
          ) : undefined
        }
      />
      {sources.map((source) => (
        <SavedRowSourceSlot
          key={source.id}
          source={source}
          args={sourceArgs}
          onResult={onSourceResult}
        />
      ))}
      <div ref={scrollerRef} className="min-h-0 flex-1 space-y-8 overflow-y-auto pb-6 pr-1">
        {hasWatchlist && relink !== null && renderWatchlistRelinkNotice(relink.label, signInAgain)}
        {errors.map((message) => (
          <div
            key={message}
            role="alert"
            className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {message}
          </div>
        ))}
        {shownRows.map((row) => {
          const seeAll = row.seeAll;
          const canSeeAll =
            seeAll !== undefined &&
            sections.get(seeAll.filterId, seeAll.sectionId, availableFeatures) !== undefined;
          return (
            <FeedRowFrame
              key={row.id}
              rowKey={row.id}
              title={row.title}
              isFocused={focusedKey === row.id}
              registerRowRef={registerRowRef}
              cardDensity={row.density}
              fullWidth
            >
              {row.cards}
              {canSeeAll && (
                <SeeMoreCard
                  variant={row.density === 'square' ? 'square' : 'poster'}
                  label="See all"
                  subtitle={row.title}
                  onClick={() =>
                    navigate({
                      tab: 'discover',
                      filter: seeAll.filterId,
                      section: seeAll.sectionId,
                    })
                  }
                />
              )}
            </FeedRowFrame>
          );
        })}
        {rows.length === 0 &&
          errors.length === 0 &&
          (busy ? (
            <p role="status" className="py-6 text-center text-xs text-ink-secondary">
              Loading saved…
            </p>
          ) : (
            <div className="rounded-card border border-line bg-card p-6 text-center">
              <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-ink">
                Nothing saved yet. Use Save or Watchlist on any title.
              </p>
            </div>
          ))}
      </div>
    </div>
  );
}
