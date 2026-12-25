import { useCallback } from 'react';
import {
  ArtistPickerModal,
  MusicViewToggle,
  TasteMapLegend,
  TasteTuningButton,
  TasteTuningModal,
  shouldShowMusicViewToggle,
} from '../components/music';
import { SeerrRequestsPanel } from '../components/views/requests/SeerrRequestsPanel';
import { refFromRecentRequest } from '../detail';
import { FEATURE_IDS, type RecentRequestItem } from '@homelobby/shared';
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
  renderAudiobooksFilterView,
  renderBooksFilterView,
  renderMusicFilterView,
  useAudiobooksDiscover,
  useBooksDiscover,
  useBrowseRows,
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

const NO_LOAD: DiscoverLoadHandle = {
  start: () => Promise.resolve(undefined),
  apply: () => undefined,
};

function filterViewParts(ctx: DiscoverFilterContext): FilterViewContext {
  return {
    focusedKey: ctx.focusedKey,
    registerRowRef: ctx.registerRowRef,
    renderFilteredRecent: ctx.renderFilteredRecent,
    onboardingBanner: ctx.onboardingBanner,
  };
}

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
  useProvider(ctx) {
    const { openDetail, closeDetail, onNavigate } = ctx;
    const openRecentRequest = useCallback(
      (req: RecentRequestItem): void => {
        const ref = refFromRecentRequest(req);
        if (ref === null) {
          return;
        }
        openDetail(ref, {
          existingRequest: req,
          onViewRequest: () => {
            closeDetail();
            onNavigate('requests');
          },
        });
      },
      [openDetail, closeDetail, onNavigate],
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
    };
  },
};

const watchlistProvider: DiscoverRowProvider = {
  id: 'watchlist',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 20,
  useProvider(ctx) {
    const { openSeerrDetail } = useDetailOpeners(ctx.openDetail);
    const watchlistRow = useWatchlistRow();
    return {
      load: defineLoad(watchlistRow.load),
      configured: watchlistRow.watchlist.length > 0,
      view: watchlistRow,
      buildRows: (peers) =>
        buildWatchlistRows(watchlistRow.watchlist, peers.view(SEERR_VIEW).configured, {
          openSeerrDetail,
        }),
    };
  },
};

const recommendationsProvider: DiscoverRowProvider = {
  id: 'recommendations',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 25,
  useProvider(ctx) {
    const { openSeerrDetail } = useDetailOpeners(ctx.openDetail);
    const row = useRecommendationsRow();
    return {
      load: defineLoad(row.load),
      configured: row.data.configured && row.data.items.length > 0,
      view: row,
      buildRows: () => buildRecommendationsRows(row.data, { openSeerrDetail }),
    };
  },
};

const seerrProvider: DiscoverRowProvider = {
  id: 'seerr',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 30,
  useProvider(ctx) {
    const { openSeerrDetail } = useDetailOpeners(ctx.openDetail);
    const seerr = useSeerrDiscover();
    return {
      load: defineLoad(seerr.load),
      configured: seerr.configured,
      view: seerr,
      buildRows: () =>
        buildSeerrRows(seerr.configured, seerr.split, {
          openSeerrDetail,
          setFilter: ctx.setFilter,
        }),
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
      searchPlaceholder: 'Search movies...',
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
      searchPlaceholder: 'Search TV shows...',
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
  useProvider(ctx) {
    const browse = useBrowseRows(ctx.active, ctx.userId, ctx.reloadTick);
    return {
      load: NO_LOAD,
      configured: false,
      view: browse,
      buildRows: () => buildBrowseRows(browse.browseEntities),
    };
  },
};

const musicProvider: DiscoverRowProvider = {
  id: 'music',
  requiresAnyFeature: [FEATURE_IDS.music],
  order: 50,
  useProvider(ctx) {
    const { openMusicDetail } = useDetailOpeners(ctx.openDetail);
    const music = useMusicDiscover(ctx.csrfToken, ctx.userId, ctx.filter === DISCOVER_FILTER_MUSIC);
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
      banner: (
        <>
          {music.picksErrorBanner}
          {music.feedBanner}
        </>
      ),
      overlay: (
        <>
        <TasteTuningModal
          open={music.tuning.open}
          csrfToken={ctx.csrfToken}
          userId={ctx.userId}
          onClose={() => music.tuning.setOpen(false)}
        />
        <ArtistPickerModal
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
      searchPlaceholder: 'Search music...',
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
  useProvider(ctx) {
    const { openDiscoverBook, openBook } = useDetailOpeners(ctx.openDetail);
    const books = useBooksDiscover(ctx.csrfToken);
    // Three fetches behind one load step: each keeps its own failure handling.
    const load = defineLoad({
      start: () =>
        Promise.allSettled([
          books.loadNew.start(),
          books.loadPopular.start(),
          books.loadDiscover.start(),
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
      searchPlaceholder: 'Search books...',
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
      searchPlaceholder: 'Search audiobooks...',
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
