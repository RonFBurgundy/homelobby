import { Suspense, lazy, useCallback, useMemo, useState } from 'react';
import { useToast } from '../components/ui';
import { postLogout } from '../services/api';
import { MusicViewToggle } from '../components/music/tasteMap/MusicTasteMapSection';
import { TasteMapLegend } from '../components/music/tasteMap/TasteMapLegend';
import { shouldShowMusicViewToggle } from '../components/music/tasteMap/musicViewMode';
import { TasteTuningButton, TasteTuningModal } from '../components/music/TasteTuningModal';
import { browseRowKey, listBrowseSources, loadBrowseEntities } from '../components/browse';
import { SeerrRequestsPanel } from '../components/views/requests/SeerrRequestsPanel';
import { isRecordOwnedByViewer } from '../actions/ownership';
import { refFromRecentRequest, type DetailRef } from '../detail';
import { requestsFocusForRecentRequest, setRequestsFocus } from '../navigation/requestsFocus';
import {
  FEATURE_IDS,
  type RecentRequestItem,
  type SeerrDiscoverRow,
  type SeerrMediaItem,
} from '@homelobby/shared';
import {
  audiobooksTabRowKeys,
  booksTabRowKeys,
  musicTabRowKeys,
} from './activeRowKeys';
import { createDetailOpeners, useDetailOpeners } from './detailOpeners';
import {
  DISCOVER_FILTER_AUDIOBOOKS,
  DISCOVER_FILTER_BOOKS,
  DISCOVER_FILTER_MOVIES,
  DISCOVER_FILTER_MUSIC,
  DISCOVER_FILTER_TV,
} from './filters';
import {
  buildAudiobookRows,
  buildBooksRows,
  buildBrowseRows,
  buildComicsRows,
  buildMusicRows,
  buildPodcastRows,
  buildRecentRows,
  buildRecommendationsRows,
  buildSeerrRows,
  buildWatchlistRows,
  RECENT_COMICS_ROW_KEY,
  RECENT_PODCAST_EPISODES_ROW_KEY,
  RECOMMENDATIONS_ROW_KEY,
  renderAudiobooksFilterView,
  renderBooksFilterView,
  renderMusicFilterView,
  useAudiobooksDiscover,
  useBooksDiscover,
  useComicsDiscover,
  useMusicDiscover,
  usePodcastsDiscover,
  useRecentRequestsRow,
  useRecommendationsRow,
  useSeerrDiscover,
  useWatchlistRow,
  type AudiobooksDiscoverState,
  type BooksDiscoverState,
  type BrowseRowsState,
  type ComicsDiscoverState,
  type FilterViewContext,
  type MusicDiscoverState,
  type PodcastsDiscoverState,
  type RecentRequestsRowState,
  type RecommendationsRowState,
  type SeerrDiscoverState,
  type WatchlistRowState,
} from './providers';
import type { BrowseEntitiesBySource } from './providers/browse';
import type { SeerrSplit } from './utils';
import {
  defineLoad,
  discoverViewKey,
  type DiscoverFilterContext,
  type DiscoverLoadHandle,
  type DiscoverRowProvider,
} from './registryTypes';

export const SEERR_VIEW = discoverViewKey<SeerrDiscoverState>('seerr');
export const MUSIC_VIEW = discoverViewKey<MusicDiscoverState>('music');
export const BOOKS_VIEW = discoverViewKey<BooksDiscoverState>('books');
export const AUDIOBOOKS_VIEW = discoverViewKey<AudiobooksDiscoverState>('audiobooks');
export const COMICS_VIEW = discoverViewKey<ComicsDiscoverState>('comics');
export const PODCASTS_VIEW = discoverViewKey<PodcastsDiscoverState>('podcasts');
export const WATCHLIST_VIEW = discoverViewKey<WatchlistRowState>('watchlist');
export const RECOMMENDATIONS_VIEW = discoverViewKey<RecommendationsRowState>('recommendations');
export const RECENT_VIEW = discoverViewKey<RecentRequestsRowState>('recent');
export const BROWSE_VIEW = discoverViewKey<BrowseRowsState>('browse');

function seerrPatchKey(mediaType: string, id: number | string): string {
  return `${mediaType}:${String(id)}`;
}

function patchSeerrItemList<T extends SeerrMediaItem>(
  items: readonly T[],
  patched: ReadonlySet<string>,
): readonly T[] {
  if (patched.size === 0) return items;
  let changed = false;
  const next = items.map((item) => {
    if (
      patched.has(seerrPatchKey(item.mediaType, item.id)) &&
      (item.status === 'unknown' || item.status === 'partially_available')
    ) {
      changed = true;
      return { ...item, status: 'pending' as const };
    }
    return item;
  });
  return changed ? next : items;
}

function patchSeerrRow(
  row: SeerrDiscoverRow | null,
  patched: ReadonlySet<string>,
): SeerrDiscoverRow | null {
  if (!row || patched.size === 0) return row;
  const items = patchSeerrItemList(row.items, patched);
  return items === row.items ? row : { ...row, items: [...items] };
}

function patchSeerrSplit(split: SeerrSplit, patched: ReadonlySet<string>): SeerrSplit {
  if (patched.size === 0) return split;
  return {
    trendingMovies: patchSeerrRow(split.trendingMovies, patched),
    popularMovies: patchSeerrRow(split.popularMovies, patched),
    trendingTv: patchSeerrRow(split.trendingTv, patched),
    popularTv: patchSeerrRow(split.popularTv, patched),
    extras: split.extras
      .map((row) => patchSeerrRow(row, patched))
      .filter((row): row is SeerrDiscoverRow => row !== null),
  };
}

function isMediaRef(ref: DetailRef): boolean {
  return (
    (ref.provider === 'seerr' || ref.provider === 'ombi') &&
    (ref.kind === 'movie' || ref.kind === 'tv')
  );
}

/** Refetches one provider's rows. A failed refetch keeps what is already shown. */
function reloadRows(load: DiscoverLoadHandle): void {
  load.start({ fresh: true }).then(
    (value) => load.apply({ status: 'fulfilled', value }),
    (reason: unknown) => {
      console.warn('[discover] row reload after cancel failed', reason);
    },
  );
}

function useSeerrPatchSet(): {
  readonly patched: ReadonlySet<string>;
  readonly markChanged: (ref: DetailRef) => void;
  readonly unmark: (ref: DetailRef) => void;
  readonly clear: () => void;
} {
  const [patched, setPatched] = useState<ReadonlySet<string>>(() => new Set());
  const markChanged = useCallback((ref: DetailRef): void => {
    if (ref.provider !== 'seerr') return;
    const key = seerrPatchKey(ref.kind, ref.id);
    setPatched((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);
  const unmark = useCallback((ref: DetailRef): void => {
    const key = seerrPatchKey(ref.kind, ref.id);
    setPatched((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);
  const clear = useCallback((): void => {
    setPatched((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);
  return { patched, markChanged, unmark, clear };
}

function filterViewParts(ctx: DiscoverFilterContext): FilterViewContext {
  return {
    focusedKey: ctx.focusedKey,
    registerRowRef: ctx.registerRowRef,
    renderFilteredRecent: ctx.renderFilteredRecent,
    onboardingBanner: ctx.onboardingBanner,
  };
}

const LazyArtistPickerModal = lazy(() =>
  import('../components/music/ArtistPickerModal').then((m) => ({
    default: m.ArtistPickerModal,
  })),
);

function renderSeerrFilter(mediaType: 'movie' | 'tv', ctx: DiscoverFilterContext): JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-2">
      <div className="min-h-0 flex-1">
        <SeerrRequestsPanel
          active={ctx.active}
          isAdmin={ctx.isAdmin}
          csrfToken={ctx.csrfToken}
          userId={ctx.userId}
          mediaType={mediaType}
          searchQuery={ctx.quickQuery}
          hideToolbar={true}
          refreshTrigger={ctx.reloadTick}
          leadingRows={ctx.hasFilteredRecent ? ctx.renderFilteredRecent(true) : undefined}
          trailingContent={ctx.footer}
        />
      </div>
    </div>
  );
}

const recentProvider: DiscoverRowProvider = {
  id: 'recent',
  order: 10,
  declaredSlots: [{ key: 'recently_requested', title: 'Recently requested', density: 'poster', likelyPresent: true }],
  useProvider(ctx) {
    const { openDetail, closeDetail, onNavigate, username, isAdmin } = ctx;
    const openRecentRequest = useCallback(
      (req: RecentRequestItem): void => {
        const ref = refFromRecentRequest(req);
        if (ref === null) {
          return;
        }
        const canView = isAdmin || isRecordOwnedByViewer(req, username);
        openDetail(ref, {
          existingRequest: req,
          ...(canView
            ? {
                onViewRequest: () => {
                  setRequestsFocus(
                    requestsFocusForRecentRequest(req, isAdmin ? 'all' : undefined),
                  );
                  closeDetail();
                  onNavigate('requests');
                },
              }
            : {}),
        });
      },
      [openDetail, closeDetail, onNavigate, username, isAdmin],
    );
    const recent = useRecentRequestsRow({
      active: ctx.active,
      userId: ctx.userId,
      filterScope: ctx.recentScopeFor(ctx.filter),
      reloadTick: ctx.reloadTick,
      savedLayout: ctx.savedLayout,
      onNavigate,
      openRecentRequest,
    });
    return {
      load: defineLoad(recent.load),
      configured: recent.recentRequests.length > 0,
      view: recent,
      buildRows: () =>
        buildRecentRows(recent.recentRequests, { renderRecentRow: recent.renderRecentRow }),
      filteredRecent: {
        show: recent.showFilteredRecentRow,
        render: (isFocused, registerRow) =>
          recent.renderRecentRow(recent.filteredRecentRequests, isFocused, registerRow),
      },
      // A request made or cancelled in a title window changes what this row lists.
      onItemChanged: recent.refresh,
      onItemCancelled: recent.refresh,
    };
  },
};

const watchlistProvider: DiscoverRowProvider = {
  id: 'watchlist',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 20,
  // Key kept for saved Discover layouts.
  declaredSlots: [{ key: 'seerr_watchlist', title: 'Your watchlist', density: 'poster', likelyPresent: false }],
  useProvider(ctx) {
    const toast = useToast();
    const { openSeerrDetail } = useDetailOpeners(ctx.openDetail);
    const watchlistRow = useWatchlistRow();
    const { patched, markChanged, unmark, clear } = useSeerrPatchSet();
    const load = useMemo(
      () =>
        defineLoad({
          start: () => watchlistRow.load.start(),
          apply: (res) => {
            clear();
            watchlistRow.load.apply(res);
          },
        }),
      [watchlistRow.load, clear],
    );
    const items = useMemo(
      () => patchSeerrItemList(watchlistRow.watchlist, patched),
      [watchlistRow.watchlist, patched],
    );
    const signInAgain = useCallback(() => {
      void (async () => {
        if (!ctx.csrfToken) {
          toast.error("Couldn't sign you out — try again");
          return;
        }
        try {
          await postLogout(ctx.csrfToken);
          window.location.assign('/');
        } catch (err) {
          console.warn('[watchlist] sign-out failed', err);
          toast.error("Couldn't sign you out — try again");
        }
      })();
    }, [ctx.csrfToken, toast]);
    return {
      load,
      configured: items.length > 0 || watchlistRow.relink !== null,
      view: watchlistRow,
      buildRows: () =>
        buildWatchlistRows(items, watchlistRow.provider, watchlistRow.relink, {
          openSeerrDetail,
          signInAgain,
        }),
      onItemChanged: markChanged,
      onItemCancelled: (ref) => {
        if (!isMediaRef(ref)) return;
        unmark(ref);
        reloadRows(load);
      },
    };
  },
};

const recommendationsProvider: DiscoverRowProvider = {
  id: 'recommendations',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 25,
  declaredSlots: [
    { key: RECOMMENDATIONS_ROW_KEY, title: 'Recommended for you', density: 'poster', likelyPresent: false },
  ],
  useProvider(ctx) {
    const { openSeerrDetail } = useDetailOpeners(ctx.openDetail);
    const row = useRecommendationsRow();
    const { patched, markChanged, unmark, clear } = useSeerrPatchSet();
    const load = useMemo(
      () =>
        defineLoad({
          start: () => row.load.start(),
          apply: (res) => {
            clear();
            row.load.apply(res);
          },
        }),
      [row.load, clear],
    );
    const patchedData = useMemo(
      () => ({
        ...row.data,
        items: patchSeerrItemList(row.data.items, patched),
      }),
      [row.data, patched],
    );
    return {
      load,
      configured: patchedData.configured && patchedData.items.length > 0,
      view: row,
      buildRows: () => buildRecommendationsRows(patchedData, { openSeerrDetail }),
      onItemChanged: markChanged,
      onItemCancelled: (ref) => {
        if (!isMediaRef(ref)) return;
        unmark(ref);
        reloadRows(load);
      },
    };
  },
};

const seerrProvider: DiscoverRowProvider = {
  id: 'seerr',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 30,
  declaredSlots: [
    { key: 'trending_movies', title: 'Trending movies', density: 'poster', likelyPresent: true },
    { key: 'popular_movies', title: 'Popular Movies', density: 'poster', likelyPresent: true },
    { key: 'trending_tv', title: 'Trending TV', density: 'poster', likelyPresent: true },
    { key: 'popular_tv', title: 'Popular TV', density: 'poster', likelyPresent: true },
  ],
  useProvider(ctx) {
    const { openSeerrDetail } = useDetailOpeners(ctx.openDetail);
    const seerr = useSeerrDiscover();
    const { patched, markChanged, unmark, clear } = useSeerrPatchSet();
    const load = useMemo(
      () =>
        defineLoad({
          start: (options) => seerr.load.start(options),
          apply: (res) => {
            clear();
            seerr.load.apply(res);
          },
        }),
      [seerr.load, clear],
    );
    const split = useMemo(() => patchSeerrSplit(seerr.split, patched), [seerr.split, patched]);
    return {
      load,
      configured: seerr.configured,
      view: seerr,
      buildRows: () =>
        buildSeerrRows(seerr.configured, split, {
          openSeerrDetail,
          setFilter: ctx.setFilter,
        }),
      onItemChanged: markChanged,
      onItemCancelled: (ref) => {
        if (!isMediaRef(ref)) return;
        unmark(ref);
        reloadRows(load);
      },
    };
  },
  filters: [
    {
      id: DISCOVER_FILTER_MOVIES,
      requiresAnyFeature: [FEATURE_IDS.moviesTv],
      label: 'Movies',
      searchTopic: 'movies',
      order: 10,
      recentScope: { domain: 'media', mediaType: 'movie' },
      searchPlaceholder: 'Search movies…',
      ownsSearch: true,
      hasOnboarding: true,
      render: (ctx) => renderSeerrFilter('movie', ctx),
    },
    {
      id: DISCOVER_FILTER_TV,
      requiresAnyFeature: [FEATURE_IDS.moviesTv],
      label: 'TV',
      searchTopic: 'TV',
      order: 20,
      recentScope: { domain: 'media', mediaType: 'tv' },
      searchPlaceholder: 'Search TV shows…',
      ownsSearch: true,
      hasOnboarding: true,
      render: (ctx) => renderSeerrFilter('tv', ctx),
    },
  ],
};

const browseProvider: DiscoverRowProvider = {
  id: 'browse',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 40,
  declaredSlots: () =>
    listBrowseSources().map((source) => ({
      key: browseRowKey(source.id),
      title: source.rowTitle,
      density: 'wide' as const,
      likelyPresent: true,
    })),
  useProvider() {
    const [browseEntities, setBrowseEntities] = useState<BrowseEntitiesBySource>({});
    const load = useMemo(
      () =>
        defineLoad({
          start: () => loadBrowseEntities(),
          apply: (res) => {
            if (res.status === 'fulfilled') {
              setBrowseEntities(res.value);
            } else {
              setBrowseEntities({});
            }
          },
        }),
      [],
    );
    const view = useMemo<BrowseRowsState>(() => ({ browseEntities }), [browseEntities]);
    const configured = Object.values(browseEntities).some((list) => list.length > 0);
    return {
      load,
      configured,
      view,
      buildRows: () => buildBrowseRows(browseEntities),
    };
  },
};

const musicProvider: DiscoverRowProvider = {
  id: 'music',
  requiresAnyFeature: [FEATURE_IDS.music],
  order: 50,
  useProvider(ctx) {
    const { openMusicDetail } = useDetailOpeners(ctx.openDetail);
    const music = useMusicDiscover(
      ctx.csrfToken,
      ctx.userId,
      ctx.filter === DISCOVER_FILTER_MUSIC,
      () => ctx.onNavigate('account:music'),
    );
    return {
      load: defineLoad(music.load),
      configured: music.configured,
      view: music,
      buildRows: () =>
        buildMusicRows(
          music.topMusicRows,
          {
            openMusicDetail,
            setFilter: ctx.setFilter,
            loadMoreMusicRow: music.loadMoreMusicRow,
          },
          music.libraryFormats,
          music.taste ?? undefined,
        ),
      onFilterSelect: () => music.setExpandedMusicRowKey(null),
      onItemChanged: (ref) => {
        if (ref.provider === 'music') {
          music.patchDetailRequested(ref.kind, ref.id);
        }
      },
      onItemCancelled: (ref) => {
        if (ref.provider !== 'trackseerr') return;
        // The rows carry `requested` patches with no memory of what they replaced: refetch them.
        void music.load.start().then((batch) => {
          const [rows] = batch;
          if (rows.status === 'fulfilled') {
            music.load.apply({ status: 'fulfilled', value: batch });
          } else {
            console.warn('[discover] music reload after cancel failed', rows.reason);
          }
        });
      },
      banner: music.feedBanner,
      overlay: (
        <>
          <TasteTuningModal
            open={music.tuning.open}
            csrfToken={ctx.csrfToken}
            userId={ctx.userId}
            onClose={() => music.tuning.setOpen(false)}
          />
          {music.picker.open && (
            <Suspense fallback={null}>
              <LazyArtistPickerModal
                open={music.picker.open}
                csrfToken={ctx.csrfToken}
                initial={music.picker.initial}
                onClose={music.picker.onClose}
                onSaved={music.picker.onSaved}
                mode={music.picker.mode}
                initialStep={music.picker.initialStep}
                onGenresSaved={music.picker.onGenresSaved}
                onFinished={music.picker.onFinished}
              />
            </Suspense>
          )}
        </>
      ),
      onboardingRefreshKey: music.onboardingRefreshKey,
    };
  },
  filters: [
    {
      id: DISCOVER_FILTER_MUSIC,
      requiresAnyFeature: [FEATURE_IDS.music],
      label: 'Music',
      searchTopic: 'music',
      order: 30,
      recentScope: { domain: 'music' },
      searchPlaceholder: 'Search music…',
      searchDomain: 'music',
      hasOnboarding: true,
      render: (ctx) =>
        renderMusicFilterView({
          music: ctx.view(MUSIC_VIEW),
          csrfToken: ctx.csrfToken,
          userId: ctx.userId,
          openMusicDetail: createDetailOpeners(ctx.openDetail).openMusicDetail,
          ...filterViewParts(ctx),
        }),
      toolbar: (ctx) => {
        const music = ctx.view(MUSIC_VIEW);
        return shouldShowMusicViewToggle({
          filterActive: true,
          sourceCount: music.tasteSourceCount,
          searchActive: false,
        }) ? (
          <>
            <MusicViewToggle mode={music.viewMode} onChange={music.setViewMode} />
            <TasteTuningButton onOpen={() => music.tuning.setOpen(true)} />
          </>
        ) : null;
      },
      fillsView: (ctx) => {
        const music = ctx.view(MUSIC_VIEW);
        return music.configured && music.viewMode === 'map';
      },
      footer: (ctx) => {
        const music = ctx.view(MUSIC_VIEW);
        return music.configured && music.viewMode === 'map' ? <TasteMapLegend /> : null;
      },
      activeRowKeys: (ctx) =>
        ctx.view(MUSIC_VIEW).viewMode === 'map' ? [] : musicTabRowKeys(ctx.view(MUSIC_VIEW).allMusicRows),
    },
  ],
};

const booksProvider: DiscoverRowProvider = {
  id: 'books',
  requiresAnyFeature: [FEATURE_IDS.books, FEATURE_IDS.audiobooks],
  order: 60,
  declaredSlots: [
    { key: 'books_trending', title: 'Trending books', density: 'poster', likelyPresent: true },
    { key: 'books_new', title: 'New in Library', density: 'poster', likelyPresent: true },
  ],
  useProvider(ctx) {
    const { openDiscoverBook, openBook } = useDetailOpeners(ctx.openDetail);
    const books = useBooksDiscover(ctx.csrfToken);
    // Three fetches behind one load step: each keeps its own failure handling.
    const load = defineLoad({
      start: (options) =>
        Promise.allSettled([
          books.loadNew.start(options),
          books.loadPopular.start(options),
          books.loadDiscover.start(options),
        ]),
      apply: (result) => {
        if (result.status !== 'fulfilled') return;
        const [newRes, popularRes, discoverRes] = result.value;
        books.loadNew.apply(newRes);
        books.loadPopular.apply(popularRes);
        books.loadDiscover.apply(discoverRes);
      },
    });
    return {
      load,
      configured: books.configured || books.bookDiscoverConfigured,
      view: books,
      buildRows: (peers) =>
        buildBooksRows(
          books.trendingBooksRow,
          books.configured,
          books.newBooks,
          peers.view(AUDIOBOOKS_VIEW).libraryFormats,
          { openDiscoverBook, openBook, setFilter: ctx.setFilter },
        ),
    };
  },
  filters: [
    {
      id: DISCOVER_FILTER_BOOKS,
      requiresAnyFeature: [FEATURE_IDS.books],
      label: 'Books',
      searchTopic: 'books',
      order: 40,
      recentScope: { domain: 'books' },
      searchPlaceholder: 'Search books…',
      searchDomain: 'books',
      hasOnboarding: true,
      render: (ctx) => {
        const openers = createDetailOpeners(ctx.openDetail);
        return renderBooksFilterView({
          books: ctx.view(BOOKS_VIEW),
          audiobooks: ctx.view(AUDIOBOOKS_VIEW),
          openBook: openers.openBook,
          openAudiobook: openers.openAudiobook,
          openDiscoverBook: openers.openDiscoverBook,
          onNavigate: ctx.onNavigate,
          ...filterViewParts(ctx),
        });
      },
      activeRowKeys: (ctx) => {
        const books = ctx.view(BOOKS_VIEW);
        const audiobooks = ctx.view(AUDIOBOOKS_VIEW);
        return booksTabRowKeys({
          nonEmptyBookDiscoverRows: books.nonEmptyBookDiscoverRows,
          booksConfigured: books.configured,
          newBooksCount: books.newBooks.length,
          popularBooksCount: books.popularBooks.length,
          audiobooksConfigured: audiobooks.configured,
          newAudiobooksCount: audiobooks.newAudiobooks.length,
        });
      },
    },
  ],
};

const audiobooksProvider: DiscoverRowProvider = {
  id: 'audiobooks',
  requiresAnyFeature: [FEATURE_IDS.audiobooks, FEATURE_IDS.books],
  order: 70,
  declaredSlots: [{ key: 'audiobooks_new', title: 'New audiobooks', density: 'square', likelyPresent: true }],
  useProvider(ctx) {
    const { openAudiobook } = useDetailOpeners(ctx.openDetail);
    const audiobooks = useAudiobooksDiscover();
    return {
      load: defineLoad(audiobooks.load),
      configured: audiobooks.configured,
      view: audiobooks,
      buildRows: () =>
        buildAudiobookRows(audiobooks.configured, audiobooks.newAudiobooks, {
          openAudiobook,
          onNavigate: ctx.onNavigate,
        }),
    };
  },
  filters: [
    {
      id: DISCOVER_FILTER_AUDIOBOOKS,
      requiresAnyFeature: [FEATURE_IDS.audiobooks],
      label: 'Audiobooks',
      order: 50,
      recentScope: { domain: 'books', mediaType: 'audiobook' },
      searchPlaceholder: 'Search audiobooks…',
      searchDomain: 'audiobooks',
      render: (ctx) => {
        const openers = createDetailOpeners(ctx.openDetail);
        return renderAudiobooksFilterView({
          audiobooks: ctx.view(AUDIOBOOKS_VIEW),
          audiobookTabDiscoverRows: ctx.view(BOOKS_VIEW).audiobookTabDiscoverRows,
          openAudiobook: openers.openAudiobook,
          openDiscoverBook: openers.openDiscoverBook,
          onNavigate: ctx.onNavigate,
          ...filterViewParts(ctx),
        });
      },
      activeRowKeys: (ctx) => {
        const audiobooks = ctx.view(AUDIOBOOKS_VIEW);
        return audiobooksTabRowKeys({
          audiobooksConfigured: audiobooks.configured,
          newAudiobooksCount: audiobooks.newAudiobooks.length,
          audiobookTabDiscoverRows: ctx.view(BOOKS_VIEW).audiobookTabDiscoverRows,
        });
      },
    },
  ],
};

const comicsProvider: DiscoverRowProvider = {
  id: 'comics',
  requiresAnyFeature: [FEATURE_IDS.comics],
  order: 80,
  declaredSlots: [
    { key: RECENT_COMICS_ROW_KEY, title: 'Recently added comics', density: 'poster', likelyPresent: true },
  ],
  useProvider(ctx) {
    const { openComic } = useDetailOpeners(ctx.openDetail);
    const comics = useComicsDiscover();
    return {
      load: defineLoad(comics.load),
      configured: comics.configured && comics.recentComics.length > 0,
      view: comics,
      buildRows: () =>
        buildComicsRows(comics.configured, comics.recentComics, {
          openComic,
          onNavigate: ctx.onNavigate,
        }),
    };
  },
};

const podcastsProvider: DiscoverRowProvider = {
  id: 'podcasts',
  requiresAnyFeature: [FEATURE_IDS.podcasts],
  order: 90,
  declaredSlots: [
    { key: RECENT_PODCAST_EPISODES_ROW_KEY, title: 'New podcast episodes', density: 'square', likelyPresent: true },
  ],
  useProvider(ctx) {
    const { openPodcastEpisode } = useDetailOpeners(ctx.openDetail);
    const podcasts = usePodcastsDiscover();
    return {
      load: defineLoad(podcasts.load),
      configured: podcasts.configured && podcasts.recentEpisodes.length > 0,
      view: podcasts,
      buildRows: () =>
        buildPodcastRows(podcasts.configured, podcasts.recentEpisodes, {
          openPodcastEpisode,
          onNavigate: ctx.onNavigate,
        }),
    };
  },
};

/** The built-in providers, in registration order. */
export const DEFAULT_DISCOVER_PROVIDERS: ReadonlyArray<DiscoverRowProvider> = [
  recentProvider,
  watchlistProvider,
  recommendationsProvider,
  seerrProvider,
  browseProvider,
  musicProvider,
  booksProvider,
  audiobooksProvider,
  comicsProvider,
  podcastsProvider,
];
