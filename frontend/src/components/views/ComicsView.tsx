import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Bookmark, BookOpenText, Search } from 'lucide-react';
import type { ComicBook, ComicLibrary, ComicSeries, ComicsResponse, SavedItem } from '@homelobby/shared';
import {
  comicSeriesFromGenreItem,
  comicSeriesFromSavedItem,
} from '../../actions';
import {
  type CatalogPageRequest,
  fetchWithSignal,
  messageOf,
  useLibraryGenres,
  usePagedCatalog,
  useSavedItems,
} from '../../hooks';
import { fetchComicSeries, fetchComics } from '../../services';
import { ArtCard, OnboardingBanner, StatusChip, ViewOptionsGroup, ViewOptionsPills, ViewToolbar, cardGridClass, useDensity, useToast } from '../ui';
import { LibraryGenresPanel } from './LibraryGenresPanel';
import { ComicSeriesDetailModal, ComicSeriesGrid, comicSavedId } from './comics/ComicParts';

const PAGE_SIZE = 24;
const BOOK_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

function libraryValue(library: ComicLibrary): string {
  return `${library.sourceId}:${library.id}`;
}

export type ComicsTab = 'all' | 'genres' | 'saved';

export interface ComicsViewProps {
  readonly userId?: number | null;
  readonly csrfToken?: string | null;
  readonly initialTab?: ComicsTab;
  /** Leaves out the page's own search box; the host's search bar does the searching. */
  readonly hideSearch?: boolean;
}

export function ComicsView({
  userId = null,
  csrfToken = null,
  initialTab = 'all',
  hideSearch = false,
}: ComicsViewProps = {}): JSX.Element {
  const density = useDensity();
  const toast = useToast();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const searchId = useId();
  const [activeTab, setActiveTab] = useState<ComicsTab>(initialTab);
  const [query, setQuery] = useState<string>('');
  const [library, setLibrary] = useState<string>('');
  const [libraries, setLibraries] = useState<ComicLibrary[]>([]);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [selected, setSelected] = useState<ComicSeries | null>(null);
  const [books, setBooks] = useState<ComicBook[]>([]);
  const [totalBooks, setTotalBooks] = useState<number>(0);
  const [booksMore, setBooksMore] = useState<boolean>(false);
  const [booksLoading, setBooksLoading] = useState<boolean>(false);
  const [booksError, setBooksError] = useState<string | null>(null);

  const savedState = useSavedItems('comic', {
    userId,
    csrfToken,
    refreshKey: refreshTick,
    noun: 'comic',
    logTag: 'ComicsView',
  });
  const { saved: savedItems, error: savedError } = savedState;

  const fetchComicsPage = useCallback(
    ({ query: q, page, signal }: CatalogPageRequest) =>
      fetchComics(
        { q, page, limit: PAGE_SIZE, ...(library ? { library } : {}) },
        fetchWithSignal(signal),
      ),
    [library],
  );
  const {
    items: series,
    configured,
    loading,
    error,
    hasMore,
    debouncedQuery,
    loadMore: loadMoreSeries,
  } = usePagedCatalog<ComicSeries, ComicsResponse>({
    fetchPage: fetchComicsPage,
    query,
    debounceMs: SEARCH_DEBOUNCE_MS,
    refreshKey: refreshTick,
    getKey: comicSavedId,
    loadError: 'Unable to load comics.',
    loadMoreError: 'Unable to load more comics.',
    onFirstPage: (result) => setLibraries(result.libraries),
  });

  const isGenresActive = activeTab === 'genres' && configured !== false;
  const libraryGenres = useLibraryGenres({
    enabled: isGenresActive,
    refreshTick,
  });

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

  useEffect(() => {
    if (savedError && (activeTab !== 'saved' || savedItems.length > 0)) {
      toast.error(savedError);
    }
  }, [savedError, activeTab, savedItems.length, toast]);

  useEffect(() => {
    if (error && series.length > 0) {
      toast.error(error);
    }
  }, [error, series.length, toast]);

  useEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [activeTab, library]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        filtersActiveCount={(activeTab !== initialTab ? 1 : 0) + (library !== '' ? 1 : 0)}
        filters={
          <>
            <ViewOptionsGroup title="Show">
              <ViewOptionsPills
                items={[
                  { id: 'all', label: 'All' },
                  { id: 'genres', label: 'Genres' },
                  { id: 'saved', label: `Saved (${savedItems.length})` },
                ]}
                activeId={activeTab}
                onSelect={(id) => setActiveTab(id as ComicsTab)}
                ariaLabel="Comics view"
              />
            </ViewOptionsGroup>
            {libraries.length > 1 && (
              <ViewOptionsGroup title="Library">
                <ViewOptionsPills
                  items={[
                    { id: '', label: 'All libraries' },
                    ...libraries.map((entry) => ({ id: libraryValue(entry), label: entry.name })),
                  ]}
                  activeId={library}
                  onSelect={(id) => {
                    setActiveTab('all');
                    setLibrary(id);
                  }}
                  ariaLabel="Library"
                />
              </ViewOptionsGroup>
            )}
          </>
        }
        right={
          hideSearch ? undefined : (
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <label htmlFor={searchId} className="sr-only">
                Search comics
              </label>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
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
                placeholder="Search comics…"
                className="h-8 w-full rounded-ctl border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
              />
            </div>
          )
        }
        onRefresh={() => setRefreshTick((n) => n + 1)}
        refreshing={
          loading || (isGenresActive && (libraryGenres.loading || libraryGenres.itemsLoading))
        }
        refreshLabel="Refresh comics"
      />

      <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto pt-4">
        <div className="mb-4 empty:hidden">
          <OnboardingBanner placement="comics" csrfToken={csrfToken} />
        </div>
        {savedError && activeTab === 'saved' && savedItems.length === 0 ? (
          <div
            role="alert"
            className="mb-4 rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {savedError}
          </div>
        ) : null}

        {activeTab === 'saved' ? (
          <SavedComicsGrid
            items={savedItems}
            onOpen={(item) => openSeries(comicSeriesFromSavedItem(item))}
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
            onOpenItem={(item) => openSeries(comicSeriesFromGenreItem(item))}
          />
        ) : (
          <>
            {error && series.length === 0 ? (
              <div
                role="alert"
                className="mb-4 rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
              >
                {error}
              </div>
            ) : null}
            {series.length > 0 ? (
              <ComicSeriesGrid
                series={series}
                gridClass={cardGridClass(density, 'poster')}
                onOpen={openSeries}
              />
            ) : !loading && !error ? (
              <div className="flex flex-col items-center gap-2 py-12 text-center text-xs text-ink-muted">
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
              <p className="text-xs text-ink-muted" role="status">
                Loading comics…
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
          csrfToken={csrfToken}
        />
      ) : null}
    </div>
  );
}

export interface SavedComicsGridProps {
  readonly items: readonly SavedItem[];
  readonly onOpen?: (item: SavedItem) => void;
}

export function SavedComicsGrid({
  items,
  onOpen,
}: SavedComicsGridProps): JSX.Element {
  const density = useDensity();
  if (items.length === 0) {
    return (
      <div className="rounded-card border border-line bg-card p-6 text-center">
        <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-ink">Nothing saved yet.</p>
        <p className="mt-1 text-xs text-ink-secondary">
          Save any comic series from the library or detail view to keep your reading list here.
        </p>
      </div>
    );
  }

  return (
    <div className={cardGridClass(density, 'poster')}>
      {items.map((item, index) => (
        <ArtCard
          key={item.itemId}
          aspect="book"
          imageUrl={item.coverUrl}
          imageAlt={`Cover for ${item.title}`}
          placeholderIcon={<BookOpenText className="h-10 w-10 text-amber/60" aria-hidden="true" />}
          title={item.title}
          subtitle={item.authors.join(', ') || 'Unknown creator'}
          priority={index < 6}
          tag={<StatusChip tone="neutral" label="COMIC" />}
          onOpen={onOpen ? () => onOpen(item) : undefined}
        />
      ))}
    </div>
  );
}
