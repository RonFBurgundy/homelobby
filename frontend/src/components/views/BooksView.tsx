import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Clock,
  Download,
  Eye,
  FolderOpen,
  Layers,
  Search,
  X,
} from 'lucide-react';
import type {
  BookBookmark,
  BookCollectionSummary,
  BookDownloadRecord,
  BookItem,
} from '@homelobby/shared';
import { AUDIOBOOK_FORMAT, useLibraryFormats, useLibraryGenres } from '../../hooks';
import type { BooksTabMode, UseBooksResult } from '../../hooks';
import { fetchBooks, getBookCoverUrl, getBookDownloadUrl } from '../../services';
import { openSavedLibraryItem } from './savedLibraryOpener';
import { fetchBookCollectionItems, fetchBookCollections } from '../../services/collectionsApi';
import { BookCoverCard, BookDetailModal } from '../media';
import { sortBooksBySeriesPosition } from '../media/BookDetailModal';
import { ArtCard, OnboardingBanner, StatusChip, ViewToolbar, cardGridClass, useDensity, useToast } from '../ui';
import { LibraryGenresPanel } from './LibraryGenresPanel';
import { SeriesGapsPanel } from './SeriesGapsPanel';
import { formatDateLabel } from '../../lib';

const NO_LOCAL_TITLES: readonly string[] = [];

export interface BooksViewProps {
  readonly state: UseBooksResult;
  /** Features the server reports as available: e-reader delivery switches send-to-e-reader controls. */
  readonly availableFeatures: ReadonlySet<string>;
  readonly isAdmin?: boolean;
  readonly csrfToken?: string | null;
  readonly userId?: number | null;
  readonly onOpenAccount?: () => void;
}

const MODE_OPTIONS: ReadonlyArray<{ readonly id: BooksTabMode; readonly label: string }> = [
  { id: 'new', label: 'New' },
  { id: 'hot', label: 'Popular' },
  { id: 'all', label: 'All books' },
  { id: 'saved', label: 'Saved' },
  { id: 'downloads', label: 'My downloads' },
];

export function BooksView({
  state,
  isAdmin = false,
  csrfToken,
  userId = null,
}: BooksViewProps): JSX.Element {
  const density = useDensity();
  const toast = useToast();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const openSavedBookReqIdRef = useRef<number>(0);
  const [selectedBook, setSelectedBook] = useState<BookItem | null>(null);
  const [bookShelves, setBookShelves] = useState<BookCollectionSummary[]>([]);
  const [bookSeries, setBookSeries] = useState<BookCollectionSummary[]>([]);
  const [selectedBookCollection, setSelectedBookCollection] =
    useState<BookCollectionSummary | null>(null);
  const [collectionBooks, setCollectionBooks] = useState<BookItem[]>([]);
  const [modalSeries, setModalSeries] = useState<{
    readonly id: string;
    readonly name: string;
    readonly books: readonly BookItem[];
  } | null>(null);
  const [authorBooks, setAuthorBooks] = useState<BookItem[]>([]);
  const [collectionBooksLoading, setCollectionBooksLoading] = useState<boolean>(false);
  const [collectionBooksError, setCollectionBooksError] = useState<string | null>(null);
  const [bookCollectionsRefreshTick, setBookCollectionsRefreshTick] = useState<number>(0);
  const freshBookCollectionsRef = useRef<boolean>(false);
  const [showCollectionFilter, setShowCollectionFilter] = useState<boolean>(false);
  const [collectionFilterQuery, setCollectionFilterQuery] = useState<string>('');
  const [showGenres, setShowGenres] = useState<boolean>(false);
  const [showGaps, setShowGaps] = useState<boolean>(false);
  const searchId = useId();

  useEffect(() => {
    setSelectedBookCollection(null);
    setShowCollectionFilter(false);
    setCollectionFilterQuery('');
    setCollectionBooks([]);
    setCollectionBooksError(null);
  }, [userId]);

  useEffect(() => {
    if (userId === null) {
      setBookShelves([]);
      setBookSeries([]);
      return;
    }
    let cancelled = false;
    const fresh = freshBookCollectionsRef.current;
    freshBookCollectionsRef.current = false;
    void fetchBookCollections(fresh ? { fresh: true } : undefined)
      .then((response) => {
        if (cancelled) {
          return;
        }
        setBookShelves(response.configured ? response.shelves : []);
        setBookSeries(response.configured ? response.series : []);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[BooksView] Failed to load book collections:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId, bookCollectionsRefreshTick]);

  useEffect(() => {
    if (selectedBookCollection === null) {
      setCollectionBooks([]);
      setCollectionBooksLoading(false);
      setCollectionBooksError(null);
      return;
    }
    let cancelled = false;
    setCollectionBooksLoading(true);
    setCollectionBooksError(null);
    void fetchBookCollectionItems(selectedBookCollection.kind, selectedBookCollection.id)
      .then((response) => {
        if (cancelled) {
          return;
        }
        setCollectionBooks(response.books);
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setCollectionBooks([]);
        setCollectionBooksError(
          err instanceof Error ? err.message : 'Unable to load collection items.',
        );
      })
      .finally(() => {
        if (!cancelled) {
          setCollectionBooksLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBookCollection, bookCollectionsRefreshTick]);

  useEffect(() => {
    if (selectedBook === null) {
      setModalSeries(null);
      return;
    }

    const matchedByName = selectedBook.seriesName
      ? bookSeries.find((series) => series.name === selectedBook.seriesName)
      : undefined;

    if (matchedByName) {
      if (
        selectedBookCollection?.kind === 'series' &&
        selectedBookCollection.id === matchedByName.id &&
        collectionBooks.length > 0
      ) {
        setModalSeries({
          id: matchedByName.id,
          name: matchedByName.name,
          books: sortBooksBySeriesPosition(collectionBooks),
        });
        return;
      }

      let cancelled = false;
      void fetchBookCollectionItems('series', matchedByName.id)
        .then((response) => {
          if (cancelled) {
            return;
          }
          setModalSeries({
            id: matchedByName.id,
            name: matchedByName.name,
            books: sortBooksBySeriesPosition(response.books),
          });
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            console.warn('[BooksView] Failed to load series siblings:', err);
            setModalSeries(null);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (
      selectedBookCollection?.kind === 'series' &&
      collectionBooks.some((entry) => entry.id === selectedBook.id)
    ) {
      setModalSeries({
        id: selectedBookCollection.id,
        name: selectedBookCollection.name,
        books: sortBooksBySeriesPosition(collectionBooks),
      });
      return;
    }

    setModalSeries((current) =>
      current && current.books.some((entry) => entry.id === selectedBook.id)
        ? current
        : null,
    );
  }, [selectedBook, bookSeries, selectedBookCollection, collectionBooks]);

  useEffect(() => {
    setAuthorBooks([]);
    if (selectedBook === null) {
      return;
    }
    const firstAuthor = selectedBook.authors[0]?.trim() ?? '';
    if (firstAuthor.length === 0) {
      return;
    }
    const normalizedAuthor = firstAuthor.toLowerCase();
    const currentBookId = selectedBook.id;
    let cancelled = false;
    void fetchBooks({ query: firstAuthor })
      .then((response) => {
        if (cancelled) {
          return;
        }
        const matching = response.books.filter(
          (candidate) =>
            candidate.id !== currentBookId &&
            candidate.authors.some(
              (author) => author.trim().toLowerCase() === normalizedAuthor,
            ),
        );
        setAuthorBooks(matching);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[BooksView] Failed to load books by author:', err);
          setAuthorBooks([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBook]);

  const orderedSeriesBooks = useMemo(
    () =>
      selectedBook && modalSeries
        ? sortBooksBySeriesPosition(
            modalSeries.books.filter((entry) => entry.id !== selectedBook.id),
          )
        : undefined,
    [selectedBook, modalSeries],
  );

  const similarBooks = useMemo(() => {
    if (!selectedBook || authorBooks.length === 0) {
      return undefined;
    }
    const seriesIds = new Set((modalSeries?.books ?? []).map((entry) => entry.id));
    const filtered = authorBooks.filter(
      (candidate) => candidate.id !== selectedBook.id && !seriesIds.has(candidate.id),
    );
    return filtered.length > 0 ? filtered.slice(0, 10) : undefined;
  }, [selectedBook, authorBooks, modalSeries]);

  const showingSearch = state.query.trim().length > 0;
  const isSavedView = !showingSearch && !showGenres && !showGaps && state.mode === 'saved';
  const isDownloadsView = !showingSearch && !showGenres && !showGaps && state.mode === 'downloads';
  const isGenresActive =
    showGenres && !showingSearch && selectedBookCollection === null && state.configured !== false;
  const libraryGenres = useLibraryGenres({
    enabled: isGenresActive,
    refreshTick: bookCollectionsRefreshTick,
  });

  const localFormatTitles = useMemo(
    () => ({
      ebook: [...state.books, ...collectionBooks].map((book) => book.title),
      audiobook: NO_LOCAL_TITLES,
    }),
    [state.books, collectionBooks],
  );
  const openTitles = useMemo(
    () =>
      selectedBook !== null && selectedBook.hasAudiobook === undefined
        ? [{ title: selectedBook.title, authors: selectedBook.authors }]
        : [],
    [selectedBook],
  );
  const libraryFormats = useLibraryFormats({ titles: openTitles, local: localFormatTitles });

  const handleDownloadClick = (): void => {
    window.setTimeout(() => {
      state.refreshActivity();
    }, 900);
  };

  const handleOpenSavedBook = useCallback(
    (bookId: number) => {
      void openSavedLibraryItem({
        target: { sourceId: 'calibre-web', format: 'ebook', onOpen: setSelectedBook },
        externalId: String(bookId),
        latestReqIdRef: openSavedBookReqIdRef,
        errorMessage: 'Could not open this book.',
        logTag: '[BooksView]',
        onErrorToast: toast.error,
      });
    },
    [toast],
  );

  const hasLoadedContent =
    state.books.length > 0 || state.bookmarks.length > 0 || state.downloads.length > 0;

  useEffect(() => {
    if (state.sendFeedback) {
      toast.success(state.sendFeedback);
      state.clearSendFeedback();
    }
  }, [state.sendFeedback, state.clearSendFeedback, toast]);

  useEffect(() => {
    if (state.error && hasLoadedContent) {
      toast.error(state.error);
    }
  }, [state.error, hasLoadedContent, toast]);

  useEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [state.mode, showGenres, showGaps, selectedBookCollection]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        right={
          <>
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <label htmlFor={searchId} className="sr-only">
                Search eBooks
              </label>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <input
                id={searchId}
                name="bookSearch"
                type="search"
                aria-label="Search eBooks"
                value={state.query}
                onChange={(event) => {
                  setSelectedBookCollection(null);
                  setShowGenres(false);
                  state.setQuery(event.target.value);
                }}
                placeholder="Search eBooks…"
                className="h-8 w-full rounded-ctl border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
              />
            </div>
            {(bookShelves.length > 0 || bookSeries.length > 0) && (
              <CollectionFilterControl
                shelves={bookShelves}
                series={bookSeries}
                selected={selectedBookCollection}
                open={showCollectionFilter}
                query={collectionFilterQuery}
                onQueryChange={setCollectionFilterQuery}
                onToggle={() => {
                  if (selectedBookCollection !== null) {
                    setSelectedBookCollection(null);
                    setShowCollectionFilter(false);
                    setCollectionFilterQuery('');
                    return;
                  }
                  setShowCollectionFilter((prev) => {
                    if (prev) {
                      setCollectionFilterQuery('');
                    }
                    return !prev;
                  });
                }}
                onClose={() => {
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                }}
                onSelect={(item) => {
                  if (showingSearch) {
                    state.setQuery('');
                  }
                  setShowGenres(false);
                  setSelectedBookCollection(item);
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                }}
                onClear={() => {
                  setSelectedBookCollection(null);
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                }}
              />
            )}
          </>
        }
        onRefresh={() => {
          state.refresh();
          freshBookCollectionsRef.current = true;
          setBookCollectionsRefreshTick((n) => n + 1);
        }}
        refreshing={
          state.loading ||
          collectionBooksLoading ||
          (isGenresActive && (libraryGenres.loading || libraryGenres.itemsLoading))
        }
        refreshLabel="Refresh eBooks"
      />

      <div className="flex shrink-0 flex-col border-b border-line-subtle py-2">
        <BooksModeTabs
          activeMode={state.mode}
          showingSearch={showingSearch}
          hasSelectedCollection={selectedBookCollection !== null}
          showGenres={showGenres}
          showGaps={showGaps}
          savedCount={state.bookmarks.length}
          downloadsCount={state.downloads.length}
          onSelectMode={(mode) => {
            setSelectedBookCollection(null);
            setShowGenres(false);
            setShowGaps(false);
            if (showingSearch) {
              state.setQuery('');
            }
            state.setMode(mode);
          }}
          onSelectGenres={() => {
            setSelectedBookCollection(null);
            if (showingSearch) {
              state.setQuery('');
            }
            setShowGaps(false);
            setShowGenres(true);
          }}
          onSelectGaps={() => {
            setSelectedBookCollection(null);
            if (showingSearch) {
              state.setQuery('');
            }
            setShowGenres(false);
            setShowGaps(true);
          }}
        />
      </div>

      <div ref={scrollerRef} className="flex-1 min-h-0 overflow-y-auto pt-4">
        <div className="mb-4 empty:hidden">
          <OnboardingBanner placement="books" csrfToken={csrfToken ?? null} />
        </div>

        {state.error && !hasLoadedContent && (
          <div
            role="alert"
            className="mb-4 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {state.error}
          </div>
        )}

        {selectedBookCollection !== null ? (
          <BookCollectionView
            collection={selectedBookCollection}
            books={collectionBooks}
            loading={collectionBooksLoading}
            error={collectionBooksError}
            onBack={() => setSelectedBookCollection(null)}
            onOpen={setSelectedBook}
          />
        ) : isSavedView ? (
          <SavedBooksGrid
            bookmarks={state.bookmarks}
            onDownloadClick={handleDownloadClick}
            onOpen={handleOpenSavedBook}
          />
        ) : isDownloadsView ? (
          <DownloadHistoryList
            downloads={state.downloads}
            onDownloadClick={handleDownloadClick}
          />
        ) : state.configured === false ? (
          <div className="rounded-card border border-line bg-card p-6 text-center">
            <BookOpen className="mx-auto h-8 w-8 text-amber/70" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-ink">
              Calibre-Web is not configured yet
            </p>
            <p className="mt-1 text-xs text-ink-secondary">
              Set CALIBRE_WEB_URL (and a non-admin CALIBRE_WEB_USERNAME / CALIBRE_WEB_PASSWORD) on
              the Home Lobby container to browse and download books directly here.
            </p>
          </div>
        ) : showGaps ? (
          <SeriesGapsPanel format="ebook" csrfToken={csrfToken ?? null} isAdmin={isAdmin} />
        ) : showGenres ? (
          <LibraryGenresPanel
            format="ebook"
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
        ) : state.loading && state.books.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
            Loading library…
          </div>
        ) : state.books.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-6 text-center">
            <p className="text-sm font-medium text-ink">
              {showingSearch ? 'No matching books found' : 'No books in this feed yet'}
            </p>
            <p className="mt-1 text-xs text-ink-secondary">
              {showingSearch
                ? 'Try a different title, author, or clear the search box.'
                : 'Check back once books are added to your Calibre library.'}
            </p>
          </div>
        ) : (
          <>
            <div className={cardGridClass(density, 'poster')}>
              {state.books.map((book, index) => (
                <BookCoverCard
                  key={book.id}
                  book={book}
                  priority={index < 8}
                  onOpen={setSelectedBook}
                />
              ))}
            </div>

            {state.hasMore && (
              <div className="mt-5 flex justify-center pb-2">
                <button
                  type="button"
                  onClick={state.loadMore}
                  disabled={state.loadingMore}
                  className="tape-deck-btn h-9 px-5 text-xs text-amber"
                >
                  <span>{state.loadingMore ? 'Loading…' : 'Load more books'}</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <BookDetailModal
        book={selectedBook}
        onClose={() => setSelectedBook(null)}
        onDownloadClick={handleDownloadClick}
        csrfToken={csrfToken ?? null}
        hasAudiobook={
          selectedBook?.hasAudiobook ??
          (selectedBook !== null &&
            libraryFormats.has(selectedBook.title, AUDIOBOOK_FORMAT, selectedBook.authors))
        }
        audiobookLookupPending={
          selectedBook !== null &&
          selectedBook.hasAudiobook === undefined &&
          libraryFormats.isPending(selectedBook.title, AUDIOBOOK_FORMAT, selectedBook.authors)
        }
        seriesTitle={modalSeries?.name}
        seriesBooks={orderedSeriesBooks}
        onOpenSeriesBook={setSelectedBook}
        similarBooks={similarBooks}
        onOpenSimilarBook={setSelectedBook}
      />
    </div>
  );
}

export interface BooksModeTabsProps {
  readonly activeMode: BooksTabMode;
  readonly showingSearch: boolean;
  readonly hasSelectedCollection: boolean;
  readonly showGenres?: boolean;
  readonly showGaps?: boolean;
  readonly savedCount: number;
  readonly downloadsCount: number;
  readonly onSelectMode: (mode: BooksTabMode) => void;
  readonly onSelectGenres?: () => void;
  readonly onSelectGaps?: () => void;
}

export function BooksModeTabs({
  activeMode,
  showingSearch,
  hasSelectedCollection,
  showGenres = false,
  showGaps = false,
  savedCount,
  downloadsCount,
  onSelectMode,
  onSelectGenres,
  onSelectGaps,
}: BooksModeTabsProps): JSX.Element {
  const gapsEngaged = showGaps && !showingSearch && !hasSelectedCollection;
  const genresEngaged = !showGaps && showGenres && !showingSearch && !hasSelectedCollection;
  return (
    <div
      role="group"
      aria-label="Book views"
      className="tape-transport-bay flex max-w-full items-center gap-1 overflow-x-auto"
    >
      {MODE_OPTIONS.map((option) => {
        const engaged =
          !showGenres && !showGaps && activeMode === option.id && !showingSearch && !hasSelectedCollection;
        const badgeCount =
          option.id === 'saved'
            ? savedCount
            : option.id === 'downloads'
              ? downloadsCount
              : null;
        return (
          <button
            key={option.id}
            type="button"
            data-active={engaged}
            onClick={() => onSelectMode(option.id)}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <span>
              {option.label}
              {badgeCount !== null && badgeCount > 0 ? ` (${badgeCount})` : ''}
            </span>
          </button>
        );
      })}
      <button
        type="button"
        data-active={genresEngaged}
        aria-pressed={genresEngaged}
        onClick={() => onSelectGenres?.()}
        className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
      >
        {genresEngaged && <span className="tape-deck-indicator" aria-hidden="true" />}
        <span>Genres</span>
      </button>
      <button
        type="button"
        data-active={gapsEngaged}
        aria-pressed={gapsEngaged}
        onClick={() => onSelectGaps?.()}
        className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
      >
        {gapsEngaged && <span className="tape-deck-indicator" aria-hidden="true" />}
        <span>Missing</span>
      </button>
    </div>
  );
}

export interface CollectionFilterControlProps {
  readonly shelves: readonly BookCollectionSummary[];
  readonly series: readonly BookCollectionSummary[];
  readonly selected: BookCollectionSummary | null;
  readonly open: boolean;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onToggle: () => void;
  readonly onClose: () => void;
  readonly onSelect: (item: BookCollectionSummary) => void;
  readonly onClear: () => void;
}

export function CollectionFilterControl({
  shelves,
  series,
  selected,
  open,
  query,
  onQueryChange,
  onToggle,
  onClose,
  onSelect,
  onClear,
}: CollectionFilterControlProps): JSX.Element {
  const isFiltered = selected !== null;
  return (
    <div
      className="relative shrink-0"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          onClose();
        }
      }}
    >
      <button
        type="button"
        data-active={isFiltered}
        aria-expanded={open}
        aria-label="Filter by shelf or series"
        onClick={onToggle}
        className={`tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-2.5 text-micro sm:text-xs ${
          isFiltered ? 'border-amber text-amber' : ''
        }`}
      >
        {isFiltered && <span className="tape-deck-indicator" aria-hidden="true" />}
        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        {isFiltered && <span className="tabular-nums">(1)</span>}
      </button>
      {open && (
        <CollectionFilterDropdown
          shelves={shelves}
          series={series}
          selected={selected}
          query={query}
          onQueryChange={onQueryChange}
          onSelect={onSelect}
          onClear={onClear}
        />
      )}
    </div>
  );
}

export interface CollectionFilterDropdownProps {
  readonly shelves: readonly BookCollectionSummary[];
  readonly series: readonly BookCollectionSummary[];
  readonly selected: BookCollectionSummary | null;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onSelect: (item: BookCollectionSummary) => void;
  readonly onClear: () => void;
}

export function CollectionFilterDropdown({
  shelves,
  series,
  selected,
  query,
  onQueryChange,
  onSelect,
  onClear,
}: CollectionFilterDropdownProps): JSX.Element {
  const filterSearchId = useId();
  const normalizedQuery = query.trim().toLowerCase();
  const filteredShelves = normalizedQuery
    ? shelves.filter((shelf) => shelf.name.toLowerCase().includes(normalizedQuery))
    : shelves;
  const filteredSeries = normalizedQuery
    ? series.filter((entry) => entry.name.toLowerCase().includes(normalizedQuery))
    : series;
  const hasMatches = filteredShelves.length > 0 || filteredSeries.length > 0;

  return (
    <div
      role="region"
      aria-label="Shelves and series filter"
      className="absolute right-0 top-full z-30 mt-1.5 w-72 rounded-card border border-line bg-elevated p-2 shadow-lg sm:w-80"
    >
      <div className="relative">
        <label htmlFor={filterSearchId} className="sr-only">
          Filter shelves and series
        </label>
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
          aria-hidden="true"
        />
        <input
          id={filterSearchId}
          name="collectionFilterSearch"
          type="search"
          aria-label="Filter shelves and series"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Filter shelves & series…"
          className="h-8 w-full rounded-ctl border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
        />
      </div>
      {selected !== null && (
        <button
          type="button"
          onClick={onClear}
          className="tape-deck-btn mt-2 h-7 w-full justify-center px-2.5 text-micro text-amber"
        >
          <X className="h-3 w-3" aria-hidden="true" />
          <span>Clear filter</span>
        </button>
      )}
      <div className="mt-2 max-h-64 overflow-y-auto">
        {hasMatches ? (
          <BookCollectionsStrip
            shelves={filteredShelves}
            series={filteredSeries}
            selected={selected}
            onSelect={onSelect}
          />
        ) : (
          <p className="px-2 py-3 text-center text-xs text-ink-muted">
            No matching shelves or series.
          </p>
        )}
      </div>
    </div>
  );
}

export function BookCollectionsStrip({
  shelves,
  series,
  selected,
  onSelect,
}: {
  readonly shelves: readonly BookCollectionSummary[];
  readonly series: readonly BookCollectionSummary[];
  readonly selected: BookCollectionSummary | null;
  readonly onSelect: (item: BookCollectionSummary) => void;
}): JSX.Element {
  return (
    <div
      role="group"
      aria-label="Collections and Series"
      className="flex flex-col gap-1"
    >
      {shelves.map((shelf) => {
        const engaged = selected?.kind === 'shelf' && selected.id === shelf.id;
        return (
          <button
            key={`shelf-${shelf.id}`}
            type="button"
            data-active={engaged}
            onClick={() => onSelect(shelf)}
            className={`tape-deck-btn h-7 w-full justify-start whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <FolderOpen className="h-3 w-3 shrink-0 text-amber/80" aria-hidden="true" />
            <span className="truncate">
              {shelf.name}
              {shelf.itemCount !== null ? ` (${shelf.itemCount})` : ''}
            </span>
          </button>
        );
      })}
      {series.map((entry) => {
        const engaged = selected?.kind === 'series' && selected.id === entry.id;
        return (
          <button
            key={`series-${entry.id}`}
            type="button"
            data-active={engaged}
            onClick={() => onSelect(entry)}
            className={`tape-deck-btn h-7 w-full justify-start whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <Layers className="h-3 w-3 shrink-0 text-amber/80" aria-hidden="true" />
            <span className="truncate">
              {entry.name}
              {entry.itemCount !== null ? ` (${entry.itemCount})` : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function BookCollectionView({
  collection,
  books,
  loading,
  error,
  onBack,
  onOpen,
}: {
  readonly collection: BookCollectionSummary;
  readonly books: readonly BookItem[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onOpen: (book: BookItem) => void;
}): JSX.Element {
  const density = useDensity();
  const prefix = collection.kind === 'shelf' ? 'Shelf' : 'Series';

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-card px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {collection.kind === 'shelf' ? (
            <FolderOpen className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
          ) : (
            <Layers className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
          )}
          <h2 className="truncate text-sm font-semibold text-ink">
            {prefix}: {collection.name}
          </h2>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro text-amber"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to All Books</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
          Loading {collection.kind}…
        </div>
      ) : books.length === 0 ? (
        <div className="rounded-card border border-line bg-card p-6 text-center">
          <p className="text-sm font-medium text-ink">
            No books in this {collection.kind} yet
          </p>
        </div>
      ) : (
        <div className={cardGridClass(density, 'poster')}>
          {books.map((book, index) => (
            <BookCoverCard
              key={book.id}
              book={book}
              priority={index < 8}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}
    </>
  );
}

export function SavedBooksGrid({
  bookmarks,
  onOpen,
}: {
  readonly bookmarks: BookBookmark[];
  readonly onDownloadClick: () => void;
  readonly onOpen: (bookId: number) => void;
}): JSX.Element {
  const density = useDensity();
  if (bookmarks.length === 0) {
    return (
      <div className="rounded-card border border-line bg-card p-6 text-center">
        <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-ink">No saved books yet</p>
        <p className="mt-1 text-xs text-ink-secondary">
          Open any book and click Save Book to keep your own personal reading list.
        </p>
      </div>
    );
  }

  return (
    <div className={cardGridClass(density, 'poster')}>
      {bookmarks.map((item, index) => (
        <ArtCard
          key={item.bookId}
          aspect="book"
          imageUrl={item.hasCover ? getBookCoverUrl(item.bookId, 'thumb') : null}
          imageAlt={`Cover for ${item.title}`}
          placeholderIcon={<BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />}
          title={item.title}
          subtitle={item.authors.join(', ') || 'Unknown author'}
          priority={index < 6}
          onOpen={() => onOpen(item.bookId)}
          tag={
            item.formats.length > 0 ? (
              <>
                {item.formats.map((fmt) => (
                  <StatusChip key={fmt.format} tone="neutral" label={fmt.format} />
                ))}
              </>
            ) : undefined
          }
        />
      ))}
    </div>
  );
}

function DownloadHistoryList({
  downloads,
  onDownloadClick,
}: {
  readonly downloads: BookDownloadRecord[];
  readonly onDownloadClick: () => void;
}): JSX.Element {
  if (downloads.length === 0) {
    return (
      <div className="rounded-card border border-line bg-card p-6 text-center">
        <Clock className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-ink">No downloads yet</p>
        <p className="mt-1 text-xs text-ink-secondary">
          Books you download from the library will automatically appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-card border border-line bg-card">
      <ul className="divide-y divide-line-subtle">
        {downloads.map((entry) => (
          <li
            key={entry.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-ink">
                {entry.title}
              </p>
              <p className="mt-0.5 truncate text-micro text-ink-secondary">
                {entry.authors.length > 0 ? `${entry.authors.join(', ')} · ` : ''}
                {formatDateLabel(entry.downloadedAt)}
              </p>
            </div>
            <a
              href={getBookDownloadUrl(entry.bookId, entry.format, {
                title: entry.title,
                authors: entry.authors,
              })}
              download
              onClick={onDownloadClick}
              className="tape-deck-btn h-8 shrink-0 px-2.5 text-micro text-amber"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{entry.format.toUpperCase()}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
