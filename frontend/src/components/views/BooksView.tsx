import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Clock,
  Download,
  FolderOpen,
  Headphones,
  Layers,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import type {
  AudiobookCollection,
  AudiobookItem,
  AudiobookSort,
  BookBookmark,
  BookCollectionSummary,
  BookDownloadRecord,
  BookFormat,
  BookItem,
} from '@homelobby/shared';
import { AUDIOBOOK_FORMAT, EBOOK_FORMAT, useLibraryFormats } from '../../hooks';
import type { BooksTabMode, UseBooksResult } from '../../hooks';
import { fetchAudiobooks, getBookDownloadUrl } from '../../services';
import {
  fetchAudiobookCollections,
  fetchBookCollectionItems,
  fetchBookCollections,
} from '../../services/collectionsApi';
import {
  AudiobookCoverCard,
  AudiobookDetailModal,
  BookCover,
  BookCoverCard,
  BookDetailModal,
} from '../media';
import { OnboardingBanner, ViewToolbar, cardGridClass, useDensity } from '../ui';

export type BooksViewSection = 'library' | 'audiobooks';

const NO_DEVICES: UseBooksResult['ereaderDevices'] = [];

/** The section to show: the requested one when available, else the other, else the request. */
export function bookSectionFor(
  requested: BooksViewSection,
  showBooks: boolean,
  showAudiobooks: boolean,
): BooksViewSection {
  if (requested === 'library' && !showBooks && showAudiobooks) return 'audiobooks';
  if (requested === 'audiobooks' && !showAudiobooks && showBooks) return 'library';
  return requested;
}

export interface BooksViewProps {
  readonly state: UseBooksResult;
  /** Features the server reports as available: books, audiobooks and e-reader delivery each switch part of this view. */
  readonly availableFeatures: ReadonlySet<string>;
  readonly isAdmin?: boolean;
  readonly csrfToken?: string | null;
  readonly userId?: number | null;
  readonly onOpenAccount?: () => void;
}

const MODE_OPTIONS: ReadonlyArray<{ readonly id: BooksTabMode; readonly label: string }> = [
  { id: 'new', label: 'New' },
  { id: 'hot', label: 'Popular' },
  { id: 'all', label: 'All Books' },
  { id: 'saved', label: 'Saved' },
  { id: 'downloads', label: 'My Downloads' },
];

const AUDIOBOOK_SORT_OPTIONS: ReadonlyArray<{
  readonly id: AudiobookSort;
  readonly label: string;
}> = [
  { id: 'newest', label: 'Newest' },
  { id: 'title', label: 'Title' },
  { id: 'author', label: 'Author' },
];

function pickPreferredFormat(
  formats: ReadonlyArray<{ readonly format: BookFormat }>,
): BookFormat | null {
  if (formats.some((f) => f.format === 'epub')) {
    return 'epub';
  }
  if (formats.some((f) => f.format === 'pdf')) {
    return 'pdf';
  }
  const first = formats[0];
  return first ? first.format : null;
}

function formatDateLabel(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function BooksView({
  state,
  availableFeatures,
  csrfToken,
  userId = null,
  onOpenAccount,
}: BooksViewProps): JSX.Element {
  const density = useDensity();
  const [requestedSection, setSection] = useState<BooksViewSection>('library');
  const showBooks = availableFeatures.has(FEATURE_IDS.books);
  const showAudiobooks = availableFeatures.has(FEATURE_IDS.audiobooks);
  // E-reader settings and every send action need e-reader delivery; without it nothing is offered.
  const ereaderDelivery = availableFeatures.has(FEATURE_IDS.ereaderDelivery);
  const smtpReady = ereaderDelivery && state.smtpConfigured;
  const ereaderDevices = ereaderDelivery ? state.ereaderDevices : NO_DEVICES;
  // Only the halves that are available can be shown, whichever one was asked for.
  const section: BooksViewSection = bookSectionFor(requestedSection, showBooks, showAudiobooks);
  const [selectedBook, setSelectedBook] = useState<BookItem | null>(null);
  const [togglingBookmark, setTogglingBookmark] = useState<boolean>(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState<number | null>(null);
  const [bookShelves, setBookShelves] = useState<BookCollectionSummary[]>([]);
  const [bookSeries, setBookSeries] = useState<BookCollectionSummary[]>([]);
  const [selectedBookCollection, setSelectedBookCollection] =
    useState<BookCollectionSummary | null>(null);
  const [collectionBooks, setCollectionBooks] = useState<BookItem[]>([]);
  const [collectionBooksLoading, setCollectionBooksLoading] = useState<boolean>(false);
  const [collectionBooksError, setCollectionBooksError] = useState<string | null>(null);
  const [bookCollectionsRefreshTick, setBookCollectionsRefreshTick] = useState<number>(0);
  const [audiobooks, setAudiobooks] = useState<AudiobookItem[]>([]);
  const [audiobooksConfigured, setAudiobooksConfigured] = useState<boolean | null>(null);
  const [audiobooksLoading, setAudiobooksLoading] = useState<boolean>(false);
  const [audiobooksError, setAudiobooksError] = useState<string | null>(null);
  const [audiobookSort, setAudiobookSort] = useState<AudiobookSort>('newest');
  const [audiobookQuery, setAudiobookQuery] = useState<string>('');
  const [debouncedAudiobookQuery, setDebouncedAudiobookQuery] = useState<string>('');
  const [audiobooksRefreshTick, setAudiobooksRefreshTick] = useState<number>(0);
  const [selectedAudiobook, setSelectedAudiobook] = useState<AudiobookItem | null>(null);
  const [audiobookCollections, setAudiobookCollections] = useState<AudiobookCollection[]>([]);
  const [audiobookSeries, setAudiobookSeries] = useState<AudiobookCollection[]>([]);
  const [selectedAudiobookCollection, setSelectedAudiobookCollection] =
    useState<AudiobookCollection | null>(null);
  const searchId = useId();
  const deviceSelectId = useId();

  useEffect(() => {
    setSelectedBookCollection(null);
    setSelectedAudiobookCollection(null);
    setCollectionBooks([]);
    setCollectionBooksError(null);
  }, [userId, section]);

  useEffect(() => {
    if (userId === null) {
      setBookShelves([]);
      setBookSeries([]);
      return;
    }
    if (section !== 'library') {
      return;
    }
    let cancelled = false;
    void fetchBookCollections()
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
  }, [section, userId, bookCollectionsRefreshTick]);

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
    if (userId === null) {
      setAudiobookCollections([]);
      setAudiobookSeries([]);
      return;
    }
    if (section !== 'audiobooks') {
      return;
    }
    let cancelled = false;
    void fetchAudiobookCollections()
      .then((response) => {
        if (cancelled) {
          return;
        }
        setAudiobookCollections(response.configured ? response.collections : []);
        setAudiobookSeries(response.configured ? response.series : []);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[BooksView] Failed to load audiobook collections:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [section, userId, audiobooksRefreshTick]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedAudiobookQuery(audiobookQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [audiobookQuery]);

  const loadAudiobooks = useCallback(async (): Promise<void> => {
    setAudiobooksLoading(true);
    setAudiobooksError(null);
    try {
      const response = await fetchAudiobooks({
        q: debouncedAudiobookQuery || undefined,
        sort: audiobookSort,
      });
      setAudiobooksConfigured(response.configured);
      setAudiobooks(response.items);
    } catch (err: unknown) {
      setAudiobooksError(
        err instanceof Error ? err.message : 'Unable to load audiobooks from Audiobookshelf.',
      );
    } finally {
      setAudiobooksLoading(false);
    }
  }, [audiobookSort, debouncedAudiobookQuery]);

  useEffect(() => {
    if (section !== 'audiobooks') {
      return;
    }
    void loadAudiobooks();
  }, [section, loadAudiobooks, audiobooksRefreshTick]);

  const showingSearch = state.query.trim().length > 0;
  const isSavedView = !showingSearch && state.mode === 'saved';
  const isDownloadsView = !showingSearch && state.mode === 'downloads';

  const localFormatTitles = useMemo(
    () => ({
      ebook: [...state.books, ...collectionBooks].map((book) => book.title),
      audiobook: audiobooks.map((item) => item.title),
    }),
    [state.books, collectionBooks, audiobooks],
  );
  const openTitles = useMemo(
    () => [
      ...(selectedBook !== null ? [{ title: selectedBook.title, authors: selectedBook.authors }] : []),
      ...(selectedAudiobook !== null ? [{ title: selectedAudiobook.title, authors: selectedAudiobook.authors }] : []),
    ],
    [selectedBook, selectedAudiobook],
  );
  const libraryFormats = useLibraryFormats({ titles: openTitles, local: localFormatTitles });

  const activeDeviceId = useMemo(() => {
    if (
      selectedDeviceId !== null &&
      ereaderDevices.some((device) => device.id === selectedDeviceId)
    ) {
      return selectedDeviceId;
    }
    const defaultDevice = ereaderDevices.find((device) => device.isDefault);
    return defaultDevice?.id ?? ereaderDevices[0]?.id;
  }, [selectedDeviceId, ereaderDevices]);

  const handleSendBook = (book: {
    readonly id: number;
    readonly title: string;
    readonly authors: readonly string[];
    readonly formats: ReadonlyArray<{ readonly format: BookFormat }>;
  }): void => {
    if (!ereaderDelivery) {
      return;
    }
    if (ereaderDevices.length === 0) {
      setSelectedBook(null);
      onOpenAccount?.();
      return;
    }
    const preferredFormat = pickPreferredFormat(book.formats);
    if (!preferredFormat) {
      return;
    }
    void state.sendToEreader(book, preferredFormat, activeDeviceId);
  };

  const handleDownloadClick = (): void => {
    window.setTimeout(() => {
      state.refreshActivity();
    }, 900);
  };

  const handleToggleSelectedBookmark = async (): Promise<void> => {
    if (!selectedBook || togglingBookmark) {
      return;
    }
    setTogglingBookmark(true);
    try {
      await state.toggleBookmark(selectedBook);
    } finally {
      setTogglingBookmark(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 empty:hidden [&:not(:empty)]:pb-3">
        <OnboardingBanner placement="books" csrfToken={csrfToken ?? null} />
      </div>
      <ViewToolbar
        left={
          showBooks && showAudiobooks ? (
          <div
            role="group"
            aria-label="Books section"
            className="tape-transport-bay flex shrink-0 items-center gap-1"
          >
            <button
              type="button"
              data-active={section === 'library'}
              onClick={() => setSection('library')}
              className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
            >
              {section === 'library' && <span className="tape-deck-indicator" aria-hidden="true" />}
              <BookOpen className="h-3 w-3 text-amber" aria-hidden="true" />
              <span>eBooks</span>
            </button>
            <button
              type="button"
              data-active={section === 'audiobooks'}
              onClick={() => setSection('audiobooks')}
              className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
            >
              {section === 'audiobooks' && (
                <span className="tape-deck-indicator" aria-hidden="true" />
              )}
              <Headphones className="h-3 w-3 text-amber" aria-hidden="true" />
              <span>Audiobooks</span>
            </button>
          </div>
          ) : undefined
        }
        right={
          <>
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <label htmlFor={searchId} className="sr-only">
                {section === 'library' ? 'Search eBooks' : 'Search audiobooks'}
              </label>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                id={searchId}
                name={section === 'library' ? 'bookSearch' : 'audiobookSearch'}
                type="search"
                aria-label={section === 'library' ? 'Search eBooks' : 'Search audiobooks'}
                value={section === 'library' ? state.query : audiobookQuery}
                onChange={(event) => {
                  if (section === 'library') {
                    setSelectedBookCollection(null);
                    state.setQuery(event.target.value);
                  } else {
                    setSelectedAudiobookCollection(null);
                    setAudiobookQuery(event.target.value);
                  }
                }}
                placeholder={section === 'library' ? 'Search eBooks...' : 'Search audiobooks...'}
                className="h-8 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
              />
            </div>
            {section === 'library' && smtpReady && ereaderDevices.length > 1 && (
              <select
                id={deviceSelectId}
                name="targetEreaderDevice"
                aria-label="Target e-reader device"
                value={activeDeviceId ?? ''}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  setSelectedDeviceId(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
                }}
                className="h-8 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] focus:border-amber focus:outline-none"
              >
                {ereaderDevices.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.label}
                  </option>
                ))}
              </select>
            )}
          </>
        }
        onRefresh={
          section === 'library'
            ? () => {
                state.refresh();
                setBookCollectionsRefreshTick((n) => n + 1);
              }
            : () => setAudiobooksRefreshTick((n) => n + 1)
        }
        refreshing={
          section === 'library' ? state.loading || collectionBooksLoading : audiobooksLoading
        }
        refreshLabel={section === 'library' ? 'Refresh eBooks' : 'Refresh audiobooks'}
      />

      {section === 'library' && (
        <div className="flex shrink-0 flex-col border-b border-line-subtle py-2">
          <div
            role="group"
            aria-label="Book views"
            className="tape-transport-bay flex max-w-full items-center gap-1 overflow-x-auto"
          >
            {MODE_OPTIONS.map((option) => {
              const engaged =
                state.mode === option.id && !showingSearch && selectedBookCollection === null;
              const badgeCount =
                option.id === 'saved'
                  ? state.bookmarks.length
                  : option.id === 'downloads'
                    ? state.downloads.length
                    : null;
              return (
                <button
                  key={option.id}
                  type="button"
                  data-active={engaged}
                  onClick={() => {
                    setSelectedBookCollection(null);
                    if (showingSearch) {
                      state.setQuery('');
                    }
                    state.setMode(option.id);
                  }}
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
          </div>
          {(bookShelves.length > 0 || bookSeries.length > 0) && (
            <BookCollectionsStrip
              shelves={bookShelves}
              series={bookSeries}
              selected={selectedBookCollection}
              onSelect={(item) => {
                if (showingSearch) {
                  state.setQuery('');
                }
                setSelectedBookCollection(item);
              }}
              onClear={() => setSelectedBookCollection(null)}
            />
          )}
        </div>
      )}

      {section === 'audiobooks' && (
        <div className="flex shrink-0 flex-col border-b border-line-subtle py-2">
          <div
            role="group"
            aria-label="Audiobook sort"
            className="tape-transport-bay flex max-w-full items-center gap-1 overflow-x-auto"
          >
            {AUDIOBOOK_SORT_OPTIONS.map((option) => {
              const engaged = audiobookSort === option.id && selectedAudiobookCollection === null;
              return (
                <button
                  key={option.id}
                  type="button"
                  data-active={engaged}
                  onClick={() => {
                    setSelectedAudiobookCollection(null);
                    setAudiobookSort(option.id);
                  }}
                  className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
                >
                  {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
          {(audiobookCollections.length > 0 || audiobookSeries.length > 0) && (
            <AudiobookCollectionsStrip
              collections={audiobookCollections}
              series={audiobookSeries}
              selected={selectedAudiobookCollection}
              onSelect={setSelectedAudiobookCollection}
              onClear={() => setSelectedAudiobookCollection(null)}
            />
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto pt-4">
        {section === 'audiobooks' ? (
          selectedAudiobookCollection !== null ? (
            <AudiobookCollectionView
              collection={selectedAudiobookCollection}
              onBack={() => setSelectedAudiobookCollection(null)}
              onOpen={setSelectedAudiobook}
            />
          ) : (
            <AudiobooksGridSection
              items={audiobooks}
              configured={audiobooksConfigured}
              loading={audiobooksLoading}
              error={audiobooksError}
              showingSearch={debouncedAudiobookQuery.length > 0}
              onOpen={setSelectedAudiobook}
            />
          )
        ) : (
          <>
        {state.sendFeedback && (
          <div
            role="status"
            className="mb-4 flex items-center justify-between gap-3 rounded-[3px] border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
          >
            <span>{state.sendFeedback}</span>
            <button
              type="button"
              onClick={state.clearSendFeedback}
              aria-label="Dismiss send status"
              className="shrink-0 rounded-[3px] p-0.5 text-status-success hover:bg-status-success/20"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {state.error && (
          <div
            role="alert"
            className="mb-4 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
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
            bookmarkedIds={state.bookmarkedIds}
            smtpConfigured={smtpReady}
            sendingBookId={state.sendingBookId}
            onBack={() => setSelectedBookCollection(null)}
            onOpen={setSelectedBook}
            onSend={handleSendBook}
          />
        ) : isSavedView ? (
          <SavedBooksGrid
            bookmarks={state.bookmarks}
            smtpConfigured={smtpReady}
            sendingBookId={state.sendingBookId}
            onSend={handleSendBook}
            onRemove={(bookId) => {
              void state.removeBookmarkById(bookId);
            }}
            onDownloadClick={handleDownloadClick}
          />
        ) : isDownloadsView ? (
          <DownloadHistoryList
            downloads={state.downloads}
            onDownloadClick={handleDownloadClick}
          />
        ) : state.configured === false ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
            <BookOpen className="mx-auto h-8 w-8 text-amber/70" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
              Calibre-Web is not configured yet
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Set CALIBRE_WEB_URL (and a non-admin CALIBRE_WEB_USERNAME / CALIBRE_WEB_PASSWORD) on
              the Home Lobby container to browse and download books directly here.
            </p>
          </div>
        ) : state.loading && state.books.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            Loading library...
          </div>
        ) : state.books.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {showingSearch ? 'No matching books found' : 'No books in this feed yet'}
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {showingSearch
                ? 'Try a different title, author, or clear the search box.'
                : 'Check back once books are added to your Calibre library.'}
            </p>
          </div>
        ) : (
          <>
            <div className={cardGridClass(density, 'poster')}>
              {state.books.map((book) => (
                <BookCoverCard
                  key={book.id}
                  book={book}
                  saved={state.bookmarkedIds.has(book.id)}
                  canSend={smtpReady && book.formats.length > 0}
                  isSending={state.sendingBookId === book.id}
                  onOpen={setSelectedBook}
                  onSend={handleSendBook}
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
                  <span>{state.loadingMore ? 'Loading...' : 'Load More Books'}</span>
                </button>
              </div>
            )}
          </>
        )}
          </>
        )}
      </div>

      <BookDetailModal
        book={selectedBook}
        onClose={() => setSelectedBook(null)}
        saved={selectedBook !== null && state.bookmarkedIds.has(selectedBook.id)}
        togglingBookmark={togglingBookmark}
        onToggleBookmark={() => {
          void handleToggleSelectedBookmark();
        }}
        smtpConfigured={smtpReady}
        ereaderCount={ereaderDevices.length}
        sending={selectedBook !== null && state.sendingBookId === selectedBook.id}
        onSendToEreader={handleSendBook}
        onOpenAccount={onOpenAccount}
        onDownloadClick={handleDownloadClick}
        csrfToken={csrfToken ?? null}
        hasAudiobook={selectedBook !== null && libraryFormats.has(selectedBook.title, AUDIOBOOK_FORMAT, selectedBook.authors)}
        audiobookLookupPending={
          selectedBook !== null && libraryFormats.isPending(selectedBook.title, AUDIOBOOK_FORMAT, selectedBook.authors)
        }
      />

      <AudiobookDetailModal
        item={selectedAudiobook}
        onClose={() => setSelectedAudiobook(null)}
        csrfToken={csrfToken ?? null}
        hasEbook={selectedAudiobook !== null && libraryFormats.has(selectedAudiobook.title, EBOOK_FORMAT, selectedAudiobook.authors)}
        ebookLookupPending={
          selectedAudiobook !== null && libraryFormats.isPending(selectedAudiobook.title, EBOOK_FORMAT, selectedAudiobook.authors)
        }
      />
    </div>
  );
}

function BookCollectionsStrip({
  shelves,
  series,
  selected,
  onSelect,
  onClear,
}: {
  readonly shelves: readonly BookCollectionSummary[];
  readonly series: readonly BookCollectionSummary[];
  readonly selected: BookCollectionSummary | null;
  readonly onSelect: (item: BookCollectionSummary) => void;
  readonly onClear: () => void;
}): JSX.Element {
  return (
    <div
      role="group"
      aria-label="Collections and Series"
      className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5"
    >
      <span className="shrink-0 text-micro font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        Collections &amp; Series
      </span>
      {selected !== null && (
        <button
          type="button"
          onClick={onClear}
          className="tape-deck-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-micro text-amber"
        >
          <span>All Books</span>
        </button>
      )}
      {shelves.map((shelf) => {
        const engaged = selected?.kind === 'shelf' && selected.id === shelf.id;
        return (
          <button
            key={`shelf-${shelf.id}`}
            type="button"
            data-active={engaged}
            onClick={() => onSelect(shelf)}
            className={`tape-deck-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <FolderOpen className="h-3 w-3 text-amber/80" aria-hidden="true" />
            <span>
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
            className={`tape-deck-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <Layers className="h-3 w-3 text-amber/80" aria-hidden="true" />
            <span>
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
  bookmarkedIds,
  smtpConfigured,
  sendingBookId,
  onBack,
  onOpen,
  onSend,
}: {
  readonly collection: BookCollectionSummary;
  readonly books: readonly BookItem[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly bookmarkedIds: ReadonlySet<number>;
  readonly smtpConfigured: boolean;
  readonly sendingBookId: number | null;
  readonly onBack: () => void;
  readonly onOpen: (book: BookItem) => void;
  readonly onSend: (book: {
    readonly id: number;
    readonly title: string;
    readonly authors: readonly string[];
    readonly formats: ReadonlyArray<{ readonly format: BookFormat }>;
  }) => void;
}): JSX.Element {
  const density = useDensity();
  const prefix = collection.kind === 'shelf' ? 'Shelf' : 'Series';

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {collection.kind === 'shelf' ? (
            <FolderOpen className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
          ) : (
            <Layers className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
          )}
          <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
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
          className="mb-4 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          Loading {collection.kind}...
        </div>
      ) : books.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            No books in this {collection.kind} yet
          </p>
        </div>
      ) : (
        <div className={cardGridClass(density, 'poster')}>
          {books.map((book) => (
            <BookCoverCard
              key={book.id}
              book={book}
              saved={bookmarkedIds.has(book.id)}
              canSend={smtpConfigured && book.formats.length > 0}
              isSending={sendingBookId === book.id}
              onOpen={onOpen}
              onSend={onSend}
            />
          ))}
        </div>
      )}
    </>
  );
}

function AudiobookCollectionsStrip({
  collections,
  series,
  selected,
  onSelect,
  onClear,
}: {
  readonly collections: readonly AudiobookCollection[];
  readonly series: readonly AudiobookCollection[];
  readonly selected: AudiobookCollection | null;
  readonly onSelect: (item: AudiobookCollection) => void;
  readonly onClear: () => void;
}): JSX.Element {
  return (
    <div
      role="group"
      aria-label="Audiobook Collections and Series"
      className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5"
    >
      <span className="shrink-0 text-micro font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        Collections &amp; Series
      </span>
      {selected !== null && (
        <button
          type="button"
          onClick={onClear}
          className="tape-deck-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-micro text-amber"
        >
          <span>All Audiobooks</span>
        </button>
      )}
      {collections.map((collection) => {
        const engaged = selected?.kind === 'collection' && selected.id === collection.id;
        return (
          <button
            key={`collection-${collection.id}`}
            type="button"
            data-active={engaged}
            onClick={() => onSelect(collection)}
            className={`tape-deck-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <FolderOpen className="h-3 w-3 text-amber/80" aria-hidden="true" />
            <span>
              {collection.name} ({collection.itemCount})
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
            className={`tape-deck-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <Layers className="h-3 w-3 text-amber/80" aria-hidden="true" />
            <span>
              {entry.name} ({entry.itemCount})
            </span>
          </button>
        );
      })}
    </div>
  );
}

function AudiobookCollectionView({
  collection,
  onBack,
  onOpen,
}: {
  readonly collection: AudiobookCollection;
  readonly onBack: () => void;
  readonly onOpen: (item: AudiobookItem) => void;
}): JSX.Element {
  const density = useDensity();
  const prefix = collection.kind === 'collection' ? 'Collection' : 'Series';

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {collection.kind === 'collection' ? (
              <FolderOpen className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            ) : (
              <Layers className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            )}
            <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {prefix}: {collection.name}
            </h2>
          </div>
          {collection.description && collection.description.trim().length > 0 && (
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{collection.description}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onBack}
          className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro text-amber"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to All Audiobooks</span>
        </button>
      </div>

      {collection.items.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            No audiobooks in this {collection.kind} yet
          </p>
        </div>
      ) : (
        <div className={cardGridClass(density, 'poster')}>
          {collection.items.map((item) => (
            <AudiobookCoverCard key={item.id} item={item} onOpen={onOpen} />
          ))}
        </div>
      )}
    </>
  );
}

function AudiobooksGridSection({
  items,
  configured,
  loading,
  error,
  showingSearch,
  onOpen,
}: {
  readonly items: readonly AudiobookItem[];
  readonly configured: boolean | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly showingSearch: boolean;
  readonly onOpen: (item: AudiobookItem) => void;
}): JSX.Element {
  const density = useDensity();
  return (
    <>
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {configured === false ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <Headphones className="mx-auto h-8 w-8 text-amber/70" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
            Audiobookshelf is not configured yet
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Set AUDIOBOOKSHELF_URL and AUDIOBOOKSHELF_API_KEY on the Home Lobby container to
            browse and download audiobooks directly here.
          </p>
        </div>
      ) : loading && items.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          Loading audiobooks...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            {showingSearch ? 'No matching audiobooks found' : 'No audiobooks in library yet'}
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {showingSearch
              ? 'Try a different title, author, narrator, or clear the search box.'
              : 'Check back once audiobooks are added to your Audiobookshelf library.'}
          </p>
        </div>
      ) : (
        <div className={cardGridClass(density, 'poster')}>
          {items.map((item) => (
            <AudiobookCoverCard key={item.id} item={item} onOpen={onOpen} />
          ))}
        </div>
      )}
    </>
  );
}

function SavedBooksGrid({
  bookmarks,
  smtpConfigured,
  sendingBookId,
  onSend,
  onRemove,
  onDownloadClick,
}: {
  readonly bookmarks: BookBookmark[];
  readonly smtpConfigured: boolean;
  readonly sendingBookId: number | null;
  readonly onSend: (book: {
    readonly id: number;
    readonly title: string;
    readonly authors: readonly string[];
    readonly formats: ReadonlyArray<{ readonly format: BookFormat }>;
  }) => void;
  readonly onRemove: (bookId: number) => void;
  readonly onDownloadClick: () => void;
}): JSX.Element {
  const density = useDensity();
  if (bookmarks.length === 0) {
    return (
      <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
        <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">No saved books yet</p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Open any book and click Save Book to keep your own personal reading list.
        </p>
      </div>
    );
  }

  return (
    <div className={cardGridClass(density, 'tile')}>
      {bookmarks.map((item) => (
        <article
          key={item.bookId}
          className="flex gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-3"
        >
          <div className="aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <BookCover bookId={item.bookId} title={item.title} hasCover={item.hasCover} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
            <div>
              <h2 className="line-clamp-2 text-xs font-semibold text-[var(--text-primary)]">
                {item.title}
              </h2>
              {item.authors.length > 0 && (
                <p className="mt-0.5 truncate text-micro text-[var(--text-secondary)]">
                  {item.authors.join(', ')}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap gap-1.5">
                {item.formats.map((fmt) => (
                  <a
                    key={fmt.format}
                    href={getBookDownloadUrl(item.bookId, fmt.format, {
                      title: item.title,
                      authors: item.authors,
                    })}
                    download
                    onClick={onDownloadClick}
                    className="tape-deck-btn h-7 px-2 text-micro text-amber"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    <span>{fmt.format.toUpperCase()}</span>
                  </a>
                ))}
                {smtpConfigured && item.formats.length > 0 && (
                  <button
                    type="button"
                    disabled={sendingBookId === item.bookId}
                    onClick={() =>
                      onSend({
                        id: item.bookId,
                        title: item.title,
                        authors: item.authors,
                        formats: item.formats,
                      })
                    }
                    aria-label={`Send ${item.title} to e-reader`}
                    className="tape-deck-btn h-7 px-2 text-micro text-amber"
                  >
                    <Send className="h-3 w-3" aria-hidden="true" />
                    <span>{sendingBookId === item.bookId ? 'Sending...' : 'Send'}</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label={`Remove ${item.title} from saved`}
                onClick={() => onRemove(item.bookId)}
                className="tape-deck-btn h-7 px-2 text-micro text-status-error"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        </article>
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
      <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
        <Clock className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">No downloads yet</p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Books you download from the library will automatically appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)]">
      <ul className="divide-y divide-[var(--border-subtle)]">
        {downloads.map((entry) => (
          <li
            key={entry.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {entry.title}
              </p>
              <p className="mt-0.5 truncate text-micro text-[var(--text-secondary)]">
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
