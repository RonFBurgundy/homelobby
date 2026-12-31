import { useCallback, useMemo, useState } from 'react';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookDiscoverRow,
  BookItem,
  BookRequestKind,
  BookSearchResult,
} from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { BookCoverCard, AudiobookCoverCard, SeeMoreCard } from '../../components/media';
import { audiobookTabRows } from '../../components/views/audiobookTabRows';
import { fetchBookDiscover, fetchBooks, postBookRequest } from '../../services/api';
import { DiscoverBookPosterCard } from '../DiscoverBookPosterCard';
import {
  AUDIOBOOK_FORMAT,
  EBOOK_FORMAT,
  useLibraryFormats,
  type LibraryFormatsLookup,
} from '../../hooks';
import type {
  AudiobooksDiscoverState,
} from './audiobooks';
import {
  NothingMatches,
  activeGenre,
  collectGenres,
  filterRows,
  genreGroup,
  matchesGenre,
  libraryOnly,
  matchesSource,
  sourceGroup,
  useFeedFilters,
  type FeedFilters,
  type FeedEye,
} from '../feedFilters';
import type {
  DiscoverLoadStep,
  FilterViewContext,
  UnifiedRowEntry,
  UnifiedRowsActions,
} from './types';

type BooksResult = Awaited<ReturnType<typeof fetchBooks>>;
type BookDiscoverResult = Awaited<ReturnType<typeof fetchBookDiscover>>;

export function buildBooksRows(
  trendingBooksRow: BookDiscoverRow | null,
  booksConfigured: boolean,
  newBooks: readonly BookItem[],
  libraryFormats: LibraryFormatsLookup,
  actions: Pick<UnifiedRowsActions, 'openDiscoverBook' | 'openBook' | 'setFilter'>,
): UnifiedRowEntry[] {
  const { openDiscoverBook, openBook, setFilter } = actions;
  const entries: UnifiedRowEntry[] = [];

  if (trendingBooksRow) {
    entries.push({
      key: 'books_trending',
      title: 'Trending books',
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key="books_trending"
          rowKey="books_trending"
          title="Trending books"
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="poster"
          fullWidth
        >
          {trendingBooksRow.items.map((book) => (
            <DiscoverBookPosterCard
              key={`books_trending-${book.id}`}
              book={book}
              hasEbook={libraryFormats.has(book.title, EBOOK_FORMAT, book.authors)}
              hasAudiobook={libraryFormats.has(book.title, AUDIOBOOK_FORMAT, book.authors)}
              onOpen={openDiscoverBook}
            />
          ))}
          <SeeMoreCard
            variant="poster"
            label="Browse books"
            subtitle="Discovery & library"
            onClick={() => setFilter('books')}
          />
        </FeedRowFrame>
      ),
    });
  }

  if (booksConfigured && newBooks.length > 0) {
    entries.push({
      key: 'books_new',
      title: 'New in Library',
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key="books_new"
          rowKey="books_new"
          title="New in Library"
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="poster"
          fullWidth
        >
          {newBooks.map((book) => (
            <BookCoverCard
              key={book.id}
              book={book}
              showFormats={false}
              onOpen={openBook}
            />
          ))}
          <SeeMoreCard
            variant="poster"
            label="Browse books"
            subtitle="Library & requests"
            onClick={() => setFilter('books')}
          />
        </FeedRowFrame>
      ),
    });
  }

  return entries;
}

export interface BooksDiscoverState {
  readonly loadNew: DiscoverLoadStep<BooksResult>;
  readonly loadPopular: DiscoverLoadStep<BooksResult>;
  readonly loadDiscover: DiscoverLoadStep<BookDiscoverResult>;
  readonly configured: boolean;
  readonly bookDiscoverConfigured: boolean;
  readonly newBooks: BookItem[];
  readonly popularBooks: BookItem[];
  readonly bookDiscoverCanRequest: boolean;
  readonly nonEmptyBookDiscoverRows: BookDiscoverRow[];
  readonly audiobookTabDiscoverRows: readonly BookDiscoverRow[];
  readonly trendingBooksRow: BookDiscoverRow | null;
  /** Ebook ownership: locally loaded Calibre titles merged with the server library index. */
  readonly libraryFormats: LibraryFormatsLookup;
  readonly filters: FeedFilters;
  readonly requestingBookId: string | null;
  readonly requestedBookIds: Set<string>;
  readonly bookRequestError: string | null;
  readonly clearBookRequestError: () => void;
  readonly handleRequestBook: (book: BookSearchResult, kind: BookRequestKind) => Promise<void>;
}

export function useBooksDiscover(csrfToken: string | null): BooksDiscoverState {
  // Requestable book quick-request state
  const [requestingBookId, setRequestingBookId] = useState<string | null>(null);
  const [requestedBookIds, setRequestedBookIds] = useState<Set<string>>(() => new Set());
  const [bookRequestError, setBookRequestError] = useState<string | null>(null);

  const [booksConfigured, setBooksConfigured] = useState<boolean>(false);
  const [newBooks, setNewBooks] = useState<BookItem[]>([]);
  const [popularBooks, setPopularBooks] = useState<BookItem[]>([]);
  const [bookDiscoverConfigured, setBookDiscoverConfigured] = useState<boolean>(false);
  const [bookDiscoverCanRequest, setBookDiscoverCanRequest] = useState<boolean>(true);
  const [bookDiscoverRows, setBookDiscoverRows] = useState<BookDiscoverRow[]>([]);
  const [bookDiscoverAudiobookRows, setBookDiscoverAudiobookRows] = useState<BookDiscoverRow[]>([]);

  const loadNew = useMemo<DiscoverLoadStep<BooksResult>>(
    () => ({
      start: (options) => fetchBooks(options?.fresh ? { feed: 'new', fresh: true } : { feed: 'new' }),
      apply: (newBooksRes) => {
        if (newBooksRes.status === 'fulfilled') {
          setBooksConfigured(newBooksRes.value.configured);
          setNewBooks(newBooksRes.value.books);
        } else {
          setBooksConfigured(false);
          setNewBooks([]);
        }
      },
    }),
    [],
  );

  const loadPopular = useMemo<DiscoverLoadStep<BooksResult>>(
    () => ({
      start: (options) => fetchBooks(options?.fresh ? { feed: 'hot', fresh: true } : { feed: 'hot' }),
      apply: (popBooksRes) => {
        if (popBooksRes.status === 'fulfilled' && popBooksRes.value.configured) {
          setPopularBooks(popBooksRes.value.books);
        } else {
          setPopularBooks([]);
        }
      },
    }),
    [],
  );

  const loadDiscover = useMemo<DiscoverLoadStep<BookDiscoverResult>>(
    () => ({
      start: () => fetchBookDiscover(),
      apply: (bookDiscoverRes) => {
        if (bookDiscoverRes.status === 'fulfilled') {
          setBookDiscoverConfigured(bookDiscoverRes.value.configured);
          setBookDiscoverCanRequest(bookDiscoverRes.value.canRequest);
          setBookDiscoverRows(bookDiscoverRes.value.rows);
          setBookDiscoverAudiobookRows(bookDiscoverRes.value.audiobookRows);
        } else {
          setBookDiscoverConfigured(false);
          setBookDiscoverCanRequest(true);
          setBookDiscoverRows([]);
        }
      },
    }),
    [],
  );

  const nonEmptyBookDiscoverRows = useMemo(
    () => (bookDiscoverConfigured ? bookDiscoverRows.filter((r) => r.items.length > 0) : []),
    [bookDiscoverConfigured, bookDiscoverRows],
  );
  const nonEmptyAudiobookDiscoverRows = useMemo(
    () =>
      bookDiscoverConfigured
        ? bookDiscoverAudiobookRows.filter((r) => r.items.length > 0)
        : [],
    [bookDiscoverConfigured, bookDiscoverAudiobookRows],
  );
  const audiobookTabDiscoverRows = useMemo(
    () => audiobookTabRows(nonEmptyAudiobookDiscoverRows, nonEmptyBookDiscoverRows),
    [nonEmptyAudiobookDiscoverRows, nonEmptyBookDiscoverRows],
  );
  const trendingBooksRow = useMemo(
    () =>
      nonEmptyBookDiscoverRows.find((r) => r.key === 'trending') ??
      nonEmptyBookDiscoverRows[0] ??
      null,
    [nonEmptyBookDiscoverRows],
  );

  const localFormatTitles = useMemo(
    () => ({ [EBOOK_FORMAT]: [...newBooks, ...popularBooks].map((book) => book.title) }),
    [newBooks, popularBooks],
  );
  const lookupTitles = useMemo(
    () => [
      ...newBooks.map((book) => ({ title: book.title, authors: book.authors })),
      ...popularBooks.map((book) => ({ title: book.title, authors: book.authors })),
      // The Audiobooks tab's own rows need ownership too, for their chips and source filter.
      ...[...nonEmptyBookDiscoverRows, ...nonEmptyAudiobookDiscoverRows].flatMap((row) =>
        row.items.map((book) => ({ title: book.title, authors: book.authors })),
      ),
    ],
    [newBooks, popularBooks, nonEmptyBookDiscoverRows, nonEmptyAudiobookDiscoverRows],
  );
  const libraryFormats = useLibraryFormats({ titles: lookupTitles, local: localFormatTitles });

  const filters = useFeedFilters();

  const clearBookRequestError = useCallback((): void => setBookRequestError(null), []);

  const handleRequestBook = useCallback(
    async (book: BookSearchResult, kind: BookRequestKind): Promise<void> => {
      if (!csrfToken) {
        setBookRequestError('Session CSRF token missing. Please refresh.');
        return;
      }
      setRequestingBookId(book.externalId);
      setBookRequestError(null);
      try {
        await postBookRequest(
          {
            kind,
            externalId: book.externalId,
            title: book.title,
            authors: book.authors,
            publishYear: book.publishYear,
            isbn: book.isbn,
            coverUrl: book.coverUrl,
            provider: book.provider ?? null,
            seriesName: book.seriesName ?? null,
            seriesPosition: book.seriesPosition ?? null,
            sourceUrl: book.sourceUrl ?? null,
            note: '',
          },
          csrfToken,
        );
        setRequestedBookIds((prev) => {
          const next = new Set(prev);
          next.add(book.externalId);
          return next;
        });
      } catch (err: unknown) {
        setBookRequestError(err instanceof Error ? err.message : 'Unable to submit book request.');
      } finally {
        setRequestingBookId(null);
      }
    },
    [csrfToken],
  );

  return {
    loadNew,
    loadPopular,
    loadDiscover,
    configured: booksConfigured,
    bookDiscoverConfigured,
    newBooks,
    popularBooks,
    bookDiscoverCanRequest,
    nonEmptyBookDiscoverRows,
    audiobookTabDiscoverRows,
    trendingBooksRow,
    libraryFormats,
    filters,
    requestingBookId,
    requestedBookIds,
    bookRequestError,
    clearBookRequestError,
    handleRequestBook,
  };
}

export interface BooksFilterViewArgs extends FilterViewContext {
  readonly books: BooksDiscoverState;
  readonly audiobooks: AudiobooksDiscoverState;
  readonly openBook: (book: BookItem) => void;
  readonly openAudiobook: (item: AudiobookItem) => void;
  readonly openDiscoverBook: (book: BookDiscoverItem) => void;
  readonly onNavigate: (tab: string) => void;
}

/**
 * The Books tab under its source and genre filters; "in my library" means the ebook is owned.
 * Genre pills come from the discovery items; library rows match on their own categories.
 */
export function filterBooksFeed(books: BooksDiscoverState, audiobooks: AudiobooksDiscoverState) {
  // Without a connected library there is nothing to split by.
  const source = books.configured ? books.filters.source : 'all';
  const options = collectGenres(
    books.nonEmptyBookDiscoverRows.flatMap((row) => row.items),
    (book) => book.genres,
  );
  const genre = activeGenre(books.filters.genre, options);
  const discoverRows =
    source === 'all' && genre === null
      ? books.nonEmptyBookDiscoverRows
      : filterRows(
          books.nonEmptyBookDiscoverRows,
          (book: BookDiscoverItem) =>
            matchesGenre(book.genres, genre) &&
            (source === 'all' ||
              matchesSource(
                books.libraryFormats.has(book.title, EBOOK_FORMAT, book.authors),
                source,
              )),
        );
  const inGenre = (book: BookItem): boolean => matchesGenre(book.categories, genre);
  return {
    source,
    options,
    genre,
    discoverRows,
    newBooks: libraryOnly(books.newBooks, source).filter(inGenre),
    popularBooks: libraryOnly(books.popularBooks, source).filter(inGenre),
    newAudiobooks: libraryOnly(audiobooks.newAudiobooks, source).filter((item) =>
      matchesGenre(item.genres, genre),
    ),
  };
}

/** The Books tab's eye. */
export function booksFeedEye(
  books: BooksDiscoverState,
  audiobooks: AudiobooksDiscoverState,
  loading: boolean,
): FeedEye {
  const feed = filterBooksFeed(books, audiobooks);
  return {
    loading,
    groups: [
      genreGroup(feed.options, feed.genre, books.filters.setGenre),
      books.configured ? sourceGroup(feed.source, books.filters.setSource) : null,
    ],
  };
}

/** The Books filter tab body. */
export function renderBooksFilterView({
  books,
  audiobooks,
  openBook,
  openAudiobook,
  openDiscoverBook,
  onNavigate,
  focusedKey,
  registerRowRef,
  renderFilteredRecent,
}: BooksFilterViewArgs): JSX.Element {
  const { configured: booksConfigured } = books;
  const { configured: audiobooksConfigured, libraryFormats } = audiobooks;
  const feed = filterBooksFeed(books, audiobooks);
  const { newBooks, popularBooks, newAudiobooks, discoverRows: nonEmptyBookDiscoverRows } = feed;
  const filteredOut =
    (feed.source !== 'all' || feed.genre !== null) &&
    nonEmptyBookDiscoverRows.length === 0 &&
    !(booksConfigured && newBooks.length + popularBooks.length > 0) &&
    !(audiobooksConfigured && newAudiobooks.length > 0);
  return (
    !booksConfigured && !audiobooksConfigured && books.nonEmptyBookDiscoverRows.length === 0 ? (
    <div className="rounded-card border border-line-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
      Book discovery, Calibre-Web library, and Audiobookshelf are not configured.
    </div>
  ) : (
    <div className="space-y-8 pb-6">
      {renderFilteredRecent()}
      {filteredOut && <NothingMatches onClear={books.filters.clear} />}
      {nonEmptyBookDiscoverRows.map((row, rowIndex) => {
        const rowKey = `book-discover-${row.key}`;
        return (
          <FeedRowFrame
            key={rowKey}
            rowKey={rowKey}
            title={row.title}
            isFocused={focusedKey === rowKey}
            registerRowRef={registerRowRef}
            cardDensity="poster"
            fullWidth
          >
            {row.items.map((book, index) => (
              <DiscoverBookPosterCard
                key={`${row.key}-${book.id}`}
                book={book}
                hasEbook={books.libraryFormats.has(book.title, EBOOK_FORMAT, book.authors)}
                hasAudiobook={libraryFormats.has(book.title, AUDIOBOOK_FORMAT, book.authors)}
                priority={rowIndex === 0 && index < 8}
                onOpen={openDiscoverBook}
              />
            ))}
            <SeeMoreCard
              variant="poster"
              label="Request books"
              subtitle="Search & request"
              onClick={() => onNavigate('books')}
            />
          </FeedRowFrame>
        );
      })}

      {booksConfigured && newBooks.length > 0 && (
        <FeedRowFrame
          rowKey="books-new"
          title="New in Your Library"
          isFocused={focusedKey === 'books-new'}
          registerRowRef={registerRowRef}
          cardDensity="poster"
          fullWidth
        >
          {newBooks.map((book, index) => (
            <BookCoverCard
              key={book.id}
              book={book}
              showFormats={false}
              priority={nonEmptyBookDiscoverRows.length === 0 && index < 8}
              onOpen={openBook}
            />
          ))}
          <SeeMoreCard
            variant="poster"
            label="Browse books"
            subtitle="Full Calibre library"
            onClick={() => onNavigate('books')}
          />
        </FeedRowFrame>
      )}

      {booksConfigured && popularBooks.length > 0 && (
        <FeedRowFrame
          rowKey="books-popular"
          title="Popular in Library"
          isFocused={focusedKey === 'books-popular'}
          registerRowRef={registerRowRef}
          cardDensity="poster"
          fullWidth
        >
          {popularBooks.map((book) => (
            <BookCoverCard
              key={book.id}
              book={book}
              showFormats={false}
              onOpen={openBook}
            />
          ))}
          <SeeMoreCard
            variant="poster"
            label="Browse books"
            subtitle="Full Calibre library"
            onClick={() => onNavigate('books')}
          />
        </FeedRowFrame>
      )}

      {audiobooksConfigured && newAudiobooks.length > 0 && (
        <FeedRowFrame
          rowKey="audiobooks_new"
          title="New audiobooks"
          isFocused={focusedKey === 'audiobooks_new'}
          registerRowRef={registerRowRef}
          cardDensity="square"
          fullWidth
        >
          {newAudiobooks.map((item) => (
            <AudiobookCoverCard
              key={item.id}
              item={item}
              onOpen={openAudiobook}
            />
          ))}
          <SeeMoreCard
            variant="square"
            label="Browse audiobooks"
            subtitle="Audiobookshelf"
            onClick={() => onNavigate('books')}
          />
        </FeedRowFrame>
      )}
    </div>
    )
  );
}
