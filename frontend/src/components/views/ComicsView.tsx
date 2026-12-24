import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Bookmark, BookOpenText, Search } from 'lucide-react';
import type { ComicBook, ComicLibrary, ComicSeries, SavedItem } from '@homelobby/shared';
import { useLibraryGenres } from '../../hooks';
import {
  deleteSavedItem,
  fetchComicSeries,
  fetchComics,
  fetchSavedItems,
  saveItem,
} from '../../services';
import { ArtCard, OnboardingBanner, StatusChip, ToolButton, ViewToolbar, cardGridClass, useDensity } from '../ui';
import { LibraryGenresPanel } from './LibraryGenresPanel';
import { ComicSeriesDetailModal, ComicSeriesGrid, comicSavedId } from './comics/ComicParts';

const PAGE_SIZE = 24;
const BOOK_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function libraryValue(library: ComicLibrary): string {
  return `${library.sourceId}:${library.id}`;
}

export type ComicsTab = 'all' | 'genres' | 'saved';

export interface ComicsViewProps {
  readonly userId?: number | null;
  readonly csrfToken?: string | null;
  readonly initialTab?: ComicsTab;
}

export function ComicsView({
  userId = null,
  csrfToken = null,
  initialTab = 'all',
}: ComicsViewProps = {}): JSX.Element {
  const density = useDensity();
  const searchId = useId();
  const libraryId = useId();
  const [activeTab, setActiveTab] = useState<ComicsTab>(initialTab);
  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [library, setLibrary] = useState<string>('');
  const [libraries, setLibraries] = useState<ComicLibrary[]>([]);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [series, setSeries] = useState<ComicSeries[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [savedError, setSavedError] = useState<string | null>(null);

  const [selected, setSelected] = useState<ComicSeries | null>(null);
  const [books, setBooks] = useState<ComicBook[]>([]);
  const [totalBooks, setTotalBooks] = useState<number>(0);
  const [booksMore, setBooksMore] = useState<boolean>(false);
  const [booksLoading, setBooksLoading] = useState<boolean>(false);
  const [booksError, setBooksError] = useState<string | null>(null);

  useEffect(() => {
    if (userId === null) {
      setSavedItems([]);
      return;
    }
    let cancelled = false;
    void fetchSavedItems()
      .then((items) => {
        if (!cancelled) {
          setSavedItems(items.filter((entry) => entry.kind === 'comic'));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[ComicsView] Failed to load saved comics:', err);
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
    async (entry: ComicSeries): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      const itemId = comicSavedId(entry);
      setSavedError(null);
      try {
        const items = savedIds.has(itemId)
          ? await deleteSavedItem('comic', itemId, csrfToken)
          : await saveItem(
              {
                kind: 'comic',
                itemId,
                title: entry.title,
                authors: entry.authors,
                coverUrl: entry.coverUrl,
              },
              csrfToken,
            );
        setSavedItems(items.filter((saved) => saved.kind === 'comic'));
      } catch (err: unknown) {
        setSavedError(messageOf(err, 'Unable to update saved comics.'));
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
        const items = await deleteSavedItem('comic', itemId, csrfToken);
        setSavedItems(items.filter((saved) => saved.kind === 'comic'));
      } catch (err: unknown) {
        setSavedError(messageOf(err, 'Unable to remove saved comic.'));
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
    void fetchComics({ q: debouncedQuery, page: 0, limit: PAGE_SIZE, ...(library ? { library } : {}) })
      .then((result) => {
        if (cancelled) return;
        setSeries(result.items);
        setLibraries(result.libraries);
        setConfigured(result.configured);
        setHasMore(result.hasMore);
        setPage(0);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(messageOf(err, 'Unable to load comics.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, library, refreshTick]);

  const isGenresActive = activeTab === 'genres' && configured !== false;
  const libraryGenres = useLibraryGenres({
    enabled: isGenresActive,
    refreshTick,
  });

  const loadMoreSeries = useCallback((): void => {
    const nextPage = page + 1;
    setLoading(true);
    void fetchComics({ q: debouncedQuery, page: nextPage, limit: PAGE_SIZE, ...(library ? { library } : {}) })
      .then((result) => {
        setSeries((prev) => {
          const seen = new Set(prev.map((s) => comicSavedId(s)));
          return [...prev, ...result.items.filter((s) => !seen.has(comicSavedId(s)))];
        });
        setHasMore(result.hasMore);
        setPage(nextPage);
      })
      .catch((err: unknown) => setError(messageOf(err, 'Unable to load more comics.')))
      .finally(() => setLoading(false));
  }, [debouncedQuery, library, page]);

  const loadBooks = useCallback((entry: ComicSeries, offset: number): void => {
    setBooksLoading(true);
    setBooksError(null);
    void fetchComicSeries(entry.sourceId, entry.id, { offset, limit: BOOK_PAGE_SIZE })
      .then((detail) => {
        setBooks((prev) => (offset === 0 ? detail.books : [...prev, ...detail.books]));
        setTotalBooks(detail.totalBooks);
        setBooksMore(detail.hasMore);
      })
      .catch((err: unknown) => setBooksError(messageOf(err, 'Unable to load books.')))
      .finally(() => setBooksLoading(false));
  }, []);

  const openSeries = useCallback(
    (entry: ComicSeries): void => {
      setSelected(entry);
      setBooks([]);
      setTotalBooks(entry.bookCount);
      setBooksMore(false);
      loadBooks(entry, 0);
    },
    [loadBooks],
  );

  const closeSeries = useCallback((): void => setSelected(null), []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 empty:hidden [&:not(:empty)]:pb-3">
        <OnboardingBanner placement="comics" csrfToken={csrfToken} />
      </div>
      <ViewToolbar
        left={
          libraries.length > 1 ? (
            <div className="flex items-center gap-2">
              <label htmlFor={libraryId} className="sr-only">
                Library
              </label>
              <select
                id={libraryId}
                name="comicLibrary"
                value={library}
                onChange={(event) => {
                  setActiveTab('all');
                  setLibrary(event.target.value);
                }}
                className="h-8 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] focus:border-amber focus:outline-none"
              >
                <option value="">All libraries</option>
                {libraries.map((entry) => (
                  <option key={libraryValue(entry)} value={libraryValue(entry)}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </div>
          ) : undefined
        }
        right={
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
            <label htmlFor={searchId} className="sr-only">
              Search comics
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              id={searchId}
              name="comicSearch"
              type="search"
              value={query}
              onChange={(event) => {
                setActiveTab('all');
                setQuery(event.target.value);
              }}
              placeholder="Search comics..."
              className="h-8 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
            />
          </div>
        }
        onRefresh={() => setRefreshTick((n) => n + 1)}
        refreshing={
          loading || (isGenresActive && (libraryGenres.loading || libraryGenres.itemsLoading))
        }
        refreshLabel="Refresh comics"
      />

      <div className="flex shrink-0 flex-col border-b border-line-subtle py-2">
        <div
          role="group"
          aria-label="Comics view"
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
          <SavedComicsGrid
            items={savedItems}
            onUnsave={(itemId) => {
              void handleUnsave(itemId);
            }}
            saveDisabled={!csrfToken}
          />
        ) : activeTab === 'genres' && configured !== false ? (
          <LibraryGenresPanel
            format="comic"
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
            {series.length > 0 ? (
              <ComicSeriesGrid
                series={series}
                gridClass={cardGridClass(density, 'poster')}
                onOpen={openSeries}
                savedIds={savedIds}
                onToggleSaved={(entry) => {
                  void toggleSaved(entry);
                }}
                saveDisabled={!csrfToken}
              />
            ) : !loading && !error ? (
              <div className="flex flex-col items-center gap-2 py-12 text-center text-xs text-[var(--text-muted)]">
                <BookOpenText className="h-8 w-8 text-amber/60" aria-hidden="true" />
                <p>
                  {configured === false
                    ? 'No comics library is available.'
                    : debouncedQuery
                      ? 'No comics match your search.'
                      : 'No comics found.'}
                </p>
              </div>
            ) : null}
            {loading && series.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]" role="status">
                Loading comics...
              </p>
            ) : null}
            {hasMore && !loading ? (
              <div className="mt-4 flex justify-center">
                <button
                  type="button"
                  onClick={loadMoreSeries}
                  className="tape-deck-btn h-9 px-4 text-xs"
                >
                  Load more comics
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {selected ? (
        <ComicSeriesDetailModal
          series={selected}
          books={books}
          totalBooks={totalBooks}
          loading={booksLoading}
          error={booksError}
          hasMore={booksMore}
          onLoadMore={() => loadBooks(selected, books.length)}
          onClose={closeSeries}
          saved={savedIds.has(comicSavedId(selected))}
          onToggleSaved={() => {
            void toggleSaved(selected);
          }}
          saveDisabled={!csrfToken}
        />
      ) : null}
    </div>
  );
}

export interface SavedComicsGridProps {
  readonly items: readonly SavedItem[];
  readonly onUnsave: (itemId: string) => void;
  readonly saveDisabled?: boolean;
}

export function SavedComicsGrid({
  items,
  onUnsave,
  saveDisabled = false,
}: SavedComicsGridProps): JSX.Element {
  const density = useDensity();
  if (items.length === 0) {
    return (
      <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
        <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">Nothing saved yet.</p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Save any comic series from the library or detail view to keep your reading list here.
        </p>
      </div>
    );
  }

  return (
    <div className={cardGridClass(density, 'poster')}>
      {items.map((item) => (
        <ArtCard
          key={item.itemId}
          aspect="book"
          imageUrl={item.coverUrl}
          imageAlt={`Cover for ${item.title}`}
          placeholderIcon={<BookOpenText className="h-10 w-10 text-amber/60" aria-hidden="true" />}
          title={item.title}
          subtitle={item.authors.join(', ') || 'Unknown creator'}
          tag={<StatusChip tone="neutral" label="COMIC" />}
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
