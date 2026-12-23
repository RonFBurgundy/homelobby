import { useCallback, useEffect, useId, useState } from 'react';
import { Podcast as PodcastIcon, Search } from 'lucide-react';
import type { PodcastEpisode, PodcastSummary } from '@homelobby/shared';
import { fetchPodcastDetail, fetchPodcasts } from '../../services';
import { ViewToolbar, cardGridClass, useDensity } from '../ui';
import { PodcastDetailModal, PodcastGrid } from './podcasts/PodcastParts';

const PAGE_SIZE = 24;
const EPISODE_PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function PodcastsView(): JSX.Element {
  const density = useDensity();
  const searchId = useId();
  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [podcasts, setPodcasts] = useState<PodcastSummary[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<PodcastSummary | null>(null);
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);
  const [totalEpisodes, setTotalEpisodes] = useState<number>(0);
  const [episodesMore, setEpisodesMore] = useState<boolean>(false);
  const [episodesLoading, setEpisodesLoading] = useState<boolean>(false);
  const [episodesError, setEpisodesError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchPodcasts({ q: debouncedQuery, page: 0, limit: PAGE_SIZE })
      .then((result) => {
        if (cancelled) return;
        setPodcasts(result.items);
        setConfigured(result.configured);
        setHasMore(result.hasMore);
        setPage(0);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(messageOf(err, 'Unable to load podcasts.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, refreshTick]);

  const loadMorePodcasts = useCallback((): void => {
    const nextPage = page + 1;
    setLoading(true);
    void fetchPodcasts({ q: debouncedQuery, page: nextPage, limit: PAGE_SIZE })
      .then((result) => {
        setPodcasts((prev) => {
          const seen = new Set(prev.map((p) => `${p.sourceId}:${p.id}`));
          return [...prev, ...result.items.filter((p) => !seen.has(`${p.sourceId}:${p.id}`))];
        });
        setHasMore(result.hasMore);
        setPage(nextPage);
      })
      .catch((err: unknown) => setError(messageOf(err, 'Unable to load more podcasts.')))
      .finally(() => setLoading(false));
  }, [debouncedQuery, page]);

  const loadEpisodes = useCallback((podcast: PodcastSummary, offset: number): void => {
    setEpisodesLoading(true);
    setEpisodesError(null);
    void fetchPodcastDetail(podcast.sourceId, podcast.id, { offset, limit: EPISODE_PAGE_SIZE })
      .then((detail) => {
        setEpisodes((prev) => (offset === 0 ? detail.episodes : [...prev, ...detail.episodes]));
        setTotalEpisodes(detail.totalEpisodes);
        setEpisodesMore(detail.hasMore);
      })
      .catch((err: unknown) => setEpisodesError(messageOf(err, 'Unable to load episodes.')))
      .finally(() => setEpisodesLoading(false));
  }, []);

  const openPodcast = useCallback(
    (podcast: PodcastSummary): void => {
      setSelected(podcast);
      setEpisodes([]);
      setTotalEpisodes(podcast.episodeCount);
      setEpisodesMore(false);
      loadEpisodes(podcast, 0);
    },
    [loadEpisodes],
  );

  const closePodcast = useCallback((): void => setSelected(null), []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        right={
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
            <label htmlFor={searchId} className="sr-only">
              Search podcasts
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              id={searchId}
              name="podcastSearch"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search podcasts..."
              className="h-8 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
            />
          </div>
        }
        onRefresh={() => setRefreshTick((n) => n + 1)}
        refreshing={loading}
        refreshLabel="Refresh podcasts"
      />

      <div className="min-h-0 flex-1 overflow-y-auto pt-4">
        {error ? (
          <div
            role="alert"
            className="mb-4 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {error}
          </div>
        ) : null}
        {podcasts.length > 0 ? (
          <PodcastGrid podcasts={podcasts} gridClass={cardGridClass(density, 'poster')} onOpen={openPodcast} />
        ) : !loading && !error ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center text-xs text-[var(--text-muted)]">
            <PodcastIcon className="h-8 w-8 text-amber/60" aria-hidden="true" />
            <p>
              {configured === false
                ? 'No podcast library is available.'
                : debouncedQuery
                  ? 'No podcasts match your search.'
                  : 'No podcasts found.'}
            </p>
          </div>
        ) : null}
        {loading && podcasts.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]" role="status">
            Loading podcasts...
          </p>
        ) : null}
        {hasMore && !loading ? (
          <div className="mt-4 flex justify-center">
            <button type="button" onClick={loadMorePodcasts} className="tape-deck-btn h-9 px-4 text-xs">
              Load more podcasts
            </button>
          </div>
        ) : null}
      </div>

      {selected ? (
        <PodcastDetailModal
          podcast={selected}
          episodes={episodes}
          totalEpisodes={totalEpisodes}
          loading={episodesLoading}
          error={episodesError}
          hasMore={episodesMore}
          onLoadMore={() => loadEpisodes(selected, episodes.length)}
          onClose={closePodcast}
        />
      ) : null}
    </div>
  );
}
