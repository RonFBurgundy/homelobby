import { useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { ArrowLeft, Loader2, RefreshCw, Search, X } from 'lucide-react';
import type { SeerrDiscoverRow, SeerrMediaItem } from '@homelobby/shared';
import { useFocusedRow, useSeerrRequests } from '../../../hooks';
import { FeedRowFrame, useDensity, useToast } from '../../../components/ui';
import { MediaPosterCard } from '../../../components/media';
import {
  readCachedSeerrRails,
  resolveSeerrSkeletonRails,
  writeCachedSeerrRails,
  type SeerrSkeletonRail,
} from '../../../discover/seerrSkeletonRails';
import { SeerrMediaDetailModal } from './SeerrMediaDetailModal';

const SKELETON_GENRE_COUNT = 8;
const SKELETON_POSTER_COUNT = 8;
const noopRegisterRowRef = (): void => undefined;

function SeerrSkeletonCard({
  compact,
}: {
  readonly compact: boolean;
}): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col overflow-hidden rounded-card border border-line-subtle bg-card"
    >
      <div className="aspect-[2/3] w-full animate-pulse bg-elevated" />
      <div className={`flex flex-1 flex-col gap-0.5 ${compact ? 'p-1.5' : 'p-2.5'}`}>
        <div className="text-xs font-semibold leading-snug">
          <span className="block h-[2.75em] w-4/5 animate-pulse rounded-ctl bg-elevated" />
        </div>
        <div className="text-micro">
          <span className="block h-[1.35em] w-1/2 animate-pulse rounded-ctl bg-elevated" />
        </div>
      </div>
    </div>
  );
}

function renderSeerrSkeletonRail(
  row: SeerrSkeletonRail,
  isFocused: boolean,
  compact: boolean,
): JSX.Element {
  return (
    <FeedRowFrame
      key={row.key}
      rowKey={row.key}
      title={row.title}
      isFocused={isFocused}
      registerRowRef={noopRegisterRowRef}
      cardDensity="poster"
      fullWidth
    >
      {Array.from({ length: SKELETON_POSTER_COUNT }).map((_, idx) => (
        <SeerrSkeletonCard key={`${row.key}-sk-${idx}`} compact={compact} />
      ))}
    </FeedRowFrame>
  );
}

export interface SeerrRequestsPanelProps {
  readonly isAdmin?: boolean;
  readonly active: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly mediaType?: 'movie' | 'tv';
  readonly searchQuery?: string;
  readonly hideToolbar?: boolean;
  readonly refreshTrigger?: number;
  /** Rendered inside the scroll area, below the genre strip, so it scrolls with the rows. */
  readonly leadingRows?: ReactNode;
  /** Rendered as the last element of the scroll area, after every row, grid and empty state. */
  readonly trailingContent?: ReactNode;
}

function buildFilteredDiscoveryRows(
  homeRows: readonly SeerrDiscoverRow[],
  mediaType: 'movie' | 'tv',
): SeerrDiscoverRow[] {
  const trendingRow = homeRows.find((r) => r.key === 'trending');
  const trendingItems = trendingRow
    ? trendingRow.items.filter((item) => item.mediaType === mediaType)
    : [];

  const result: SeerrDiscoverRow[] = [];

  if (trendingItems.length > 0) {
    result.push({
      key: `trending-${mediaType}`,
      feed: 'trending',
      title: mediaType === 'movie' ? 'Trending movies' : 'Trending TV',
      items: trendingItems,
    });
  }

  const targetKeys =
    mediaType === 'movie' ? ['movies', 'upcoming_movies'] : ['tv', 'upcoming_tv'];

  for (const key of targetKeys) {
    const row = homeRows.find((r) => r.key === key);
    if (row) {
      result.push(row);
    }
  }

  return result;
}

export function SeerrRequestsPanel({
  active,
  csrfToken,
  userId,
  mediaType,
  searchQuery,
  hideToolbar = false,
  refreshTrigger,
  leadingRows,
  trailingContent,
}: SeerrRequestsPanelProps): JSX.Element {
  const searchId = useId();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const toast = useToast();
  const compact = useDensity() === 'compact';
  const lastToastedErrorRef = useRef<string | null>(null);
  const state = useSeerrRequests(active, csrfToken, userId);

  useEffect(() => {
    if (mediaType !== undefined && mediaType !== state.genreMediaType) {
      state.setGenreMediaType(mediaType);
    }
  }, [mediaType, state.genreMediaType, state.setGenreMediaType]);

  useEffect(() => {
    if (searchQuery !== undefined && searchQuery !== state.searchQuery) {
      state.setSearchQuery(searchQuery);
    }
  }, [searchQuery, state.searchQuery, state.setSearchQuery]);

  const prevRefreshTriggerRef = useRef<number | undefined>(refreshTrigger);
  useEffect(() => {
    if (refreshTrigger !== undefined && refreshTrigger !== prevRefreshTriggerRef.current) {
      prevRefreshTriggerRef.current = refreshTrigger;
      state.refresh();
    }
  }, [refreshTrigger, state.refresh]);

  const effectiveMediaType = mediaType ?? state.genreMediaType;
  const effectiveSearchQuery = searchQuery ?? state.searchQuery;

  const visibleRows = useMemo(
    () => buildFilteredDiscoveryRows(state.homeRows, effectiveMediaType),
    [state.homeRows, effectiveMediaType],
  );

  const cachedSkeletonRails = useMemo(
    () => readCachedSeerrRails(userId, effectiveMediaType),
    [userId, effectiveMediaType],
  );
  const skeletonRails = useMemo(
    () =>
      resolveSeerrSkeletonRails({
        mediaType: effectiveMediaType,
        cachedRails: cachedSkeletonRails,
        knownRows: visibleRows,
      }),
    [effectiveMediaType, cachedSkeletonRails, visibleRows],
  );

  const resolvedRailsSignature = visibleRows.map((row) => `${row.key}:${row.title}`).join('\n');
  useEffect(() => {
    if (!active || state.loading || visibleRows.length === 0) return;
    writeCachedSeerrRails(
      userId,
      effectiveMediaType,
      visibleRows.map((row) => ({ key: row.key, title: row.title })),
    );
  }, [active, state.loading, userId, effectiveMediaType, resolvedRailsSignature]);

  const homeRowKeys = useMemo(
    () => visibleRows.filter((row) => row.items.length > 0).map((row) => row.key),
    [visibleRows],
  );
  const { focusedKey, registerRowRef } = useFocusedRow(homeRowKeys, {
    scrollContainerRef,
  });

  const isRefreshing = state.selectedGenre !== null ? state.genreLoading : state.loading;
  const trimmedQuery = effectiveSearchQuery.trim();
  const hasVisibleContent =
    trimmedQuery.length > 0
      ? state.searchResults.length > 0
      : state.selectedGenre !== null
        ? state.genreResults.length > 0
        : visibleRows.length > 0;
  const showInitialRailsSkeleton =
    trimmedQuery.length === 0 &&
    state.selectedGenre === null &&
    state.homeRows.length === 0 &&
    (state.loading || (active && state.configured === null && state.error === null));
  const showGenreStripSkeleton =
    trimmedQuery.length === 0 &&
    state.genres.length === 0 &&
    (state.genresLoading ||
      state.loading ||
      (active && state.configured === null && state.error === null));

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [effectiveMediaType]);

  useEffect(() => {
    if (state.error && hasVisibleContent && state.error !== lastToastedErrorRef.current) {
      lastToastedErrorRef.current = state.error;
      toast.error(state.error);
    } else if (!state.error) {
      lastToastedErrorRef.current = null;
    }
  }, [state.error, hasVisibleContent, toast]);

  const handleOpenItem = (item: SeerrMediaItem) => {
    state.openDetail({ mediaType: item.mediaType, id: item.id });
  };

  const handleQuickMovieRequest = (item: SeerrMediaItem) => {
    void state.requestMedia({
      mediaType: item.mediaType,
      mediaId: item.id,
      is4k: false,
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top search, Movies | TV toggle & Refresh */}
      {!hideToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-2.5">
          <div
            role="group"
            aria-label="Media type"
            className="tape-transport-bay inline-flex shrink-0 items-center gap-1"
          >
            {(['movie', 'tv'] as const).map((mt) => {
              const engaged = effectiveMediaType === mt;
              return (
                <button
                  key={mt}
                  type="button"
                  data-active={engaged}
                  onClick={() => state.setGenreMediaType(mt)}
                  className="tape-deck-btn h-8 whitespace-nowrap px-3 text-micro sm:text-xs"
                >
                  {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                  <span>{mt === 'movie' ? 'Movies' : 'TV'}</span>
                </button>
              );
            })}
          </div>

          <div className="flex w-full min-w-0 flex-nowrap items-center justify-end gap-2 sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <label htmlFor={searchId} className="sr-only">
                Search movies and TV shows
              </label>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <input
                id={searchId}
                name="seerr-search"
                type="search"
                value={effectiveSearchQuery}
                onChange={(event) => state.setSearchQuery(event.target.value)}
                placeholder="Search movies & TV shows…"
                className="h-8 w-full rounded-ctl border border-line bg-surface pl-9 pr-9 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
              />
              {effectiveSearchQuery.length > 0 && (
                <button
                  type="button"
                  onClick={() => state.setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-ctl text-ink-secondary hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={state.refresh}
              disabled={isRefreshing}
              aria-label="Refresh"
              title="Refresh"
              className="tape-deck-btn inline-flex h-8 w-8 shrink-0 items-center justify-center p-0 text-amber disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      )}

      {/* Main scrollable region */}
      <div ref={scrollContainerRef} className={`flex-1 min-h-0 overflow-y-auto ${hideToolbar ? 'pt-2' : 'pt-4'}`}>
        {state.configured === false ? (
          <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
            Seerr is not configured. Ask an administrator to add Seerr in Services.
          </div>
        ) : (
          <div className="space-y-5">
            {/* Genre strip (when not searching) */}
            {trimmedQuery.length === 0 && state.genres.length > 0 ? (
              <div className="flex h-8 items-center gap-1.5 overflow-x-auto py-0.5">
                {state.genres.map((genre) => {
                  const activeGenre = state.selectedGenre?.id === genre.id;
                  return (
                    <button
                      key={genre.id}
                      type="button"
                      onClick={() => state.selectGenre(genre)}
                      className={`h-7 shrink-0 whitespace-nowrap rounded-ctl border px-2.5 text-micro font-semibold transition-colors ${
                        activeGenre
                          ? 'border-amber bg-amber/15 text-amber'
                          : 'border-line bg-elevated text-ink-secondary hover:border-amber/40 hover:text-ink'
                      }`}
                    >
                      {genre.name}
                    </button>
                  );
                })}
              </div>
            ) : showGenreStripSkeleton ? (
              <div
                aria-busy="true"
                aria-label="Loading genres"
                className="flex h-8 items-center gap-1.5 overflow-hidden py-0.5"
              >
                {Array.from({ length: SKELETON_GENRE_COUNT }).map((_, idx) => (
                  <div
                    key={`genre-sk-${idx}`}
                    className="h-7 w-16 shrink-0 animate-pulse rounded-ctl border border-line bg-elevated"
                  />
                ))}
              </div>
            ) : null}

            {trimmedQuery.length === 0 && leadingRows}

            {state.error && !hasVisibleContent && (
              <div
                role="alert"
                className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                {state.error}
              </div>
            )}

            {state.loading &&
              trimmedQuery.length > 0 &&
              state.searchResults.length === 0 && (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-ink-secondary">
                  <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
                  <span>Loading discovery…</span>
                </div>
              )}

            {/* Search results grid */}
            {trimmedQuery.length > 0 ? (
              state.searchResults.length === 0 && !state.loading ? (
                <div className="rounded-card border border-line-subtle bg-card p-6 text-center text-xs text-ink-secondary">
                  No results found for &ldquo;{trimmedQuery}&rdquo;.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                    {state.searchResults.map((item, index) => (
                      <MediaPosterCard
                        key={`${item.mediaType}-${item.id}`}
                        item={item}
                        onOpen={handleOpenItem}
                        onQuickRequest={handleQuickMovieRequest}
                        quickRequestDisabled={state.submittingRequest}
                        priority={index < 6}
                      />
                    ))}
                  </div>

                  {state.hasMoreSearch && (
                    <div className="mt-4 flex justify-center pb-2">
                      <button
                        type="button"
                        onClick={state.loadMoreSearch}
                        disabled={state.loadingMoreSearch}
                        className="tape-deck-btn h-9 px-5 text-xs text-amber"
                      >
                        {state.loadingMoreSearch && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>
                          {state.loadingMoreSearch ? 'Loading…' : 'Load more results'}
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )
            ) : state.selectedGenre !== null ? (
              /* Paginated Genre Results Grid */
              <div className="space-y-4 pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={state.clearGenre}
                    className="tape-deck-btn h-8 px-3 text-micro text-amber"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back to Discover</span>
                  </button>
                  <span className="font-mono text-xs font-bold uppercase tracking-wider text-ink">
                    {state.genreMediaType === 'movie' ? 'Movies' : 'TV'} &middot;{' '}
                    {state.selectedGenre.name}
                  </span>
                </div>

                {state.genreLoading && state.genreResults.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-xs text-ink-secondary">
                    <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
                    <span>Loading {state.selectedGenre.name}…</span>
                  </div>
                ) : state.genreResults.length === 0 ? (
                  <div className="rounded-card border border-line-subtle bg-card p-6 text-center text-xs text-ink-secondary">
                    No titles found for {state.selectedGenre.name}.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {state.genreResults.map((item, index) => (
                        <MediaPosterCard
                          key={`${item.mediaType}-${item.id}`}
                          item={item}
                          onOpen={handleOpenItem}
                          onQuickRequest={handleQuickMovieRequest}
                          quickRequestDisabled={state.submittingRequest}
                          priority={index < 6}
                        />
                      ))}
                    </div>

                    {state.hasMoreGenre && (
                      <div className="mt-4 flex justify-center pb-2">
                        <button
                          type="button"
                          onClick={state.loadMoreGenre}
                          disabled={state.loadingMoreGenre}
                          className="tape-deck-btn h-9 px-5 text-xs text-amber"
                        >
                          {state.loadingMoreGenre && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          )}
                          <span>{state.loadingMoreGenre ? 'Loading…' : 'Load more'}</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              /* Multi-row horizontal scroll rails filtered by Movies | TV */
              <div
                className="space-y-6 pb-2"
                aria-busy={showInitialRailsSkeleton || undefined}
                aria-label={showInitialRailsSkeleton ? 'Loading discovery' : undefined}
              >
                {showInitialRailsSkeleton
                  ? skeletonRails.map((row, idx) =>
                      renderSeerrSkeletonRail(row, idx === 0 && !leadingRows, compact),
                    )
                  : visibleRows.map((row, rowIndex) =>
                      row.items.length === 0 ? (
                        <section key={row.key} aria-label={row.title} className="space-y-2.5">
                          <div className="flex items-center justify-between">
                            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-ink/90">
                              {row.title}
                            </h3>
                            <span className="rounded-ctl border border-line bg-card px-1.5 py-0.5 font-mono text-micro font-bold text-ink/85">
                              0
                            </span>
                          </div>
                          <div className="rounded-card border border-line-subtle bg-card px-4 py-3 text-xs text-ink-muted">
                            No items available in this row.
                          </div>
                        </section>
                      ) : (
                        <FeedRowFrame
                          key={row.key}
                          rowKey={row.key}
                          title={row.title}
                          isFocused={focusedKey === row.key}
                          registerRowRef={registerRowRef}
                          cardDensity="poster"
                          fullWidth
                        >
                          {row.items.map((item, index) => (
                            <MediaPosterCard
                              key={`${row.key}-${item.mediaType}-${item.id}`}
                              item={item}
                              onOpen={handleOpenItem}
                              priority={rowIndex === 0 && !leadingRows && index < 6}
                            />
                          ))}
                        </FeedRowFrame>
                      ),
                    )}
              </div>
            )}
          </div>
        )}
        {trimmedQuery.length === 0 && trailingContent}
      </div>

      <SeerrMediaDetailModal
        open={state.selectedItem !== null}
        detail={state.detail}
        loading={state.detailLoading}
        error={state.detailError}
        submitting={state.submittingRequest}
        csrfToken={csrfToken}
        onClose={state.closeDetail}
        onSubmitRequest={state.requestMedia}
        onRequestCancelled={() => {
          state.reloadDetail();
          state.refresh();
        }}
        onSelectRecommendation={handleOpenItem}
        onIssueReported={state.refresh}
      />
    </div>
  );
}
