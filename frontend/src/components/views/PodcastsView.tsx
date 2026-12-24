import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Bookmark, Podcast as PodcastIcon, Search } from 'lucide-react';
import type { PodcastEpisode, PodcastSummary, SavedItem } from '@homelobby/shared';
import { useLibraryGenres } from '../../hooks';
import {
  deleteSavedItem,
  fetchPodcastDetail,
  fetchPodcasts,
  fetchSavedItems,
  saveItem,
} from '../../services';
import { ArtCard, OnboardingBanner, StatusChip, ToolButton, ViewToolbar, cardGridClass, useDensity } from '../ui';
import { LibraryGenresPanel } from './LibraryGenresPanel';
import { PodcastDetailModal, PodcastGrid, podcastSavedId } from './podcasts/PodcastParts';

const PAGE_SIZE = 24;
const EPISODE_PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export type PodcastsTab = 'all' | 'genres' | 'saved';

export interface PodcastsViewProps {
  readonly userId?: number | null;
  readonly csrfToken?: string | null;
  readonly initialTab?: PodcastsTab;
}

export function PodcastsView({
  userId = null,
  csrfToken = null,
  initialTab = 'all',
}: PodcastsViewProps = {}): JSX.Element {
  const density = useDensity();
  const searchId = useId();
  const [activeTab, setActiveTab] = useState<PodcastsTab>(initialTab);
  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [podcasts, setPodcasts] = useState<PodcastSummary[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [savedError, setSavedError] = useState<string | null>(null);

  const [selected, setSelected] = useState<PodcastSummary | null>(null);
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);
  const [totalEpisodes, setTotalEpisodes] = useState<number>(0);
  const [episodesMore, setEpisodesMore] = useState<boolean>(false);
  const [episodesLoading, setEpisodesLoading] = useState<boolean>(false);
  const [episodesError, setEpisodesError] = useState<string | null>(null);

  useEffect(() => {
    if (userId === null) {
      setSavedItems([]);
      return;
    }
    let cancelled = false;
    void fetchSavedItems()
      .then((items) => {
        if (!cancelled) {
          setSavedItems(items.filter((entry) => entry.kind === 'podcast'));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[PodcastsView] Failed to load saved podcasts:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId, refreshTick]);

  const savedIds = useMemo(
    () => new Set(savedItems.map((entry) => entry.itemId)),
    [savedItems],
  );

  const toggleSaved = useCallback(
    async (podcast: PodcastSummary): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      const itemId = podcastSavedId(podcast);
      setSavedError(null);
      try {
        const items = savedIds.has(itemId)
          ? await deleteSavedItem('podcast', itemId, csrfToken)
          : await saveItem(
              {
                kind: 'podcast',
                itemId,
                title: podcast.title,
                authors: podcast.author ? [podcast.author] : [],
                coverUrl: podcast.coverUrl,
              },
              csrfToken,
            );
        setSavedItems(items.filter((saved) => saved.kind === 'podcast'));
      } catch (err: unknown) {
        setSavedError(messageOf(err, 'Unable to update saved podcasts.'));
      }
    },
    [csrfToken, savedIds],
  );

  const handleUnsave = useCallback(
    async (itemId: string): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      setSavedError(null);
      try {
        const items = await deleteSavedItem('podcast', itemId, csrfToken);
        setSavedItems(items.filter((saved) => saved.kind === 'podcast'));
      } catch (err: unknown) {
        setSavedError(messageOf(err, 'Unable to remove saved podcast.'));
      }
    },
    [csrfToken],
  );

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

  const isGenresActive = activeTab === 'genres' && configured !== false;
  const libraryGenres = useLibraryGenres({
    enabled: isGenresActive,
    refreshTick,
  });

  const loadMorePodcasts = useCallback((): void => {
    const nextPage = page + 1;
    setLoading(true);
    void fetchPodcasts({ q: debouncedQuery, page: nextPage, limit: PAGE_SIZE })
      .then((result) => {
        setPodcasts((prev) => {
          const seen = new Set(prev.map((p) => podcastSavedId(p)));
          return [...prev, ...result.items.filter((p) => !seen.has(podcastSavedId(p)))];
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
      <div className="shrink-0 empty:hidden [&:not(:empty)]:pb-3">
        <OnboardingBanner placement="podcasts" csrfToken={csrfToken} />
      </div>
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
              onChange={(event) => {
                setActiveTab('all');
                setQuery(event.target.value);
              }}
              placeholder="Search podcasts..."
              className="h-8 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
            />
          </div>
        }
        onRefresh={() => setRefreshTick((n) => n + 1)}
        refreshing={
          loading || (isGenresActive && (libraryGenres.loading || libraryGenres.itemsLoading))
        }
        refreshLabel="Refresh podcasts"
      />

      <div className="flex shrink-0 flex-col border-b border-line-subtle py-2">
        <div
          role="group"
          aria-label="Podcasts view"
          className="tape-transport-bay flex max-w-full items-center gap-1 overflow-x-auto"
        >
          <button
            type="button"
            data-active={activeTab === 'all'}
            aria-pressed={activeTab === 'all'}
            onClick={() => setActiveTab('all')}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
          >
            {activeTab === 'all' && <span className="tape-deck-indicator" aria-hidden="true" />}
            <span>All</span>
          </button>
          <button
            type="button"
            data-active={activeTab === 'genres'}
            aria-pressed={activeTab === 'genres'}
            onClick={() => setActiveTab('genres')}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
          >
            {activeTab === 'genres' && <span className="tape-deck-indicator" aria-hidden="true" />}
            <span>Genres</span>
          </button>
          <button
            type="button"
            data-active={activeTab === 'saved'}
            aria-pressed={activeTab === 'saved'}
            onClick={() => setActiveTab('saved')}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
          >
            {activeTab === 'saved' && <span className="tape-deck-indicator" aria-hidden="true" />}
            <span>Saved ({savedItems.length})</span>
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pt-4">
        {savedError ? (
          <div
            role="alert"
            className="mb-4 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {savedError}
          </div>
        ) : null}

        {activeTab === 'saved' ? (
          <SavedPodcastsGrid
            items={savedItems}
            onUnsave={(itemId) => {
              void handleUnsave(itemId);
            }}
            saveDisabled={!csrfToken}
          />
        ) : activeTab === 'genres' && configured !== false ? (
          <LibraryGenresPanel
            format="podcast"
            genres={libraryGenres.genres}
            loading={libraryGenres.loading}
            error={libraryGenres.error}
            selectedGenre={libraryGenres.selectedGenre}
            items={libraryGenres.items}
            itemsLoading={libraryGenres.itemsLoading}
            itemsError={libraryGenres.itemsError}
            onSelectGenre={libraryGenres.selectGenre}
            onBack={libraryGenres.clearGenre}
          />
        ) : (
          <>
            {error ? (
              <div
                role="alert"
                className="mb-4 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
              >
                {error}
              </div>
            ) : null}
            {podcasts.length > 0 ? (
              <PodcastGrid
                podcasts={podcasts}
                gridClass={cardGridClass(density, 'poster')}
                onOpen={openPodcast}
                savedIds={savedIds}
                onToggleSaved={(podcast) => {
                  void toggleSaved(podcast);
                }}
                saveDisabled={!csrfToken}
              />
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
                <button
                  type="button"
                  onClick={loadMorePodcasts}
                  className="tape-deck-btn h-9 px-4 text-xs"
                >
                  Load more podcasts
                </button>
              </div>
            ) : null}
          </>
        )}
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
          saved={savedIds.has(podcastSavedId(selected))}
          onToggleSaved={() => {
            void toggleSaved(selected);
          }}
          saveDisabled={!csrfToken}
        />
      ) : null}
    </div>
  );
}

export interface SavedPodcastsGridProps {
  readonly items: readonly SavedItem[];
  readonly onUnsave: (itemId: string) => void;
  readonly saveDisabled?: boolean;
}

export function SavedPodcastsGrid({
  items,
  onUnsave,
  saveDisabled = false,
}: SavedPodcastsGridProps): JSX.Element {
  const density = useDensity();
  if (items.length === 0) {
    return (
      <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
        <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">Nothing saved yet.</p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Save any podcast from the library or detail view to keep your listening list here.
        </p>
      </div>
    );
  }

  return (
    <div className={cardGridClass(density, 'poster')}>
      {items.map((item) => (
        <ArtCard
          key={item.itemId}
          aspect="square"
          imageUrl={item.coverUrl}
          imageAlt={`Cover for ${item.title}`}
          placeholderIcon={<PodcastIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />}
          title={item.title}
          subtitle={item.authors.join(', ') || 'Unknown host'}
          tag={<StatusChip tone="neutral" label="PODCAST" />}
          tools={
            <ToolButton
              icon={<Bookmark className="fill-current text-amber" />}
              label="Unsave"
              ariaLabel={`Remove ${item.title} from saved`}
              ariaPressed={true}
              variant="accent"
              disabled={saveDisabled}
              onClick={() => onUnsave(item.itemId)}
            />
          }
        />
      ))}
    </div>
  );
}
