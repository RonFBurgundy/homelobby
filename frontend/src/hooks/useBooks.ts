import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BookBookmark,
  BookDownloadRecord,
  BookFeed,
  BookFormat,
  BookItem,
  CreateEreaderDeviceRequest,
  EreaderDevice,
} from '@homelobby/shared';
import {
  createEreaderDevice,
  deleteBookBookmark,
  deleteEreaderDevice,
  fetchBookActivity,
  fetchBooks,
  fetchEreaderSettings,
  saveBookBookmark,
  sendBookToEreader,
} from '../services';
import {
  fetchWithSignal,
  messageOf,
  usePagedCatalog,
  type CatalogPage,
  type CatalogPageRequest,
} from './usePagedCatalog';

interface BooksCatalogPage extends CatalogPage<BookItem> {
  readonly nextOffset: number | null;
  readonly fetchedQuery: string;
}

export type BooksTabMode = BookFeed | 'saved' | 'downloads' | 'ereaders';

export interface UseBooksResult {
  readonly configured: boolean | null;
  readonly mode: BooksTabMode;
  readonly query: string;
  readonly books: BookItem[];
  readonly bookmarks: BookBookmark[];
  readonly bookmarkedIds: ReadonlySet<number>;
  readonly downloads: BookDownloadRecord[];
  readonly smtpConfigured: boolean;
  readonly ereaderDevices: EreaderDevice[];
  readonly ereaderMutating: boolean;
  readonly sendingBookId: number | null;
  readonly sendFeedback: string | null;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly setMode: (mode: BooksTabMode) => void;
  readonly setQuery: (query: string) => void;
  readonly refresh: () => void;
  readonly refreshActivity: () => void;
  readonly loadMore: () => void;
  readonly toggleBookmark: (book: BookItem) => Promise<void>;
  readonly removeBookmarkById: (bookId: number) => Promise<void>;
  readonly addEreaderDevice: (input: CreateEreaderDeviceRequest) => Promise<void>;
  readonly removeEreaderDevice: (id: number) => Promise<void>;
  readonly sendToEreader: (
    book: { id: number; title: string; authors: readonly string[] },
    format: BookFormat,
    deviceId?: number,
  ) => Promise<void>;
  readonly clearSendFeedback: () => void;
}

/** What a visit to the books page loaded, kept so a return shows it at once. */
export interface BooksSnapshot {
  /** Feature key the data was loaded under; a different one discards the data. */
  readonly featureKey: string;
  readonly mode: BooksTabMode;
  readonly query: string;
  /** The mode and (trimmed) query the stored list was fetched for. */
  readonly listMode: BooksTabMode;
  readonly listQuery: string;
  readonly configured: boolean | null;
  readonly books: BookItem[];
  readonly hasMore: boolean;
  readonly nextOffset: number | null;
  readonly bookmarks: BookBookmark[];
  readonly downloads: BookDownloadRecord[];
  readonly smtpConfigured: boolean;
  readonly ereaderDevices: EreaderDevice[];
}

/** The stored snapshot when it still describes this feature set, else undefined. */
export function usableBooksSnapshot(
  snapshot: BooksSnapshot | undefined,
  featureKey: string,
): BooksSnapshot | undefined {
  return snapshot !== undefined && snapshot.featureKey === featureKey ? snapshot : undefined;
}

/** The stored list when it was fetched for exactly this mode and query, else undefined. */
export function reusableBooksList(
  snapshot: BooksSnapshot | undefined,
  mode: BooksTabMode,
  query: string,
): BookItem[] | undefined {
  return snapshot !== undefined && snapshot.listMode === mode && snapshot.listQuery === query.trim()
    ? snapshot.books
    : undefined;
}

export interface UseBooksOptions {
  /** Feature key to tag reported data with (see `BooksSnapshot.featureKey`). */
  readonly featureKey?: string;
  /** Data kept from an earlier visit; shown at once, then refetched quietly. */
  readonly initial?: BooksSnapshot;
  /** Called with the latest data whenever it changes. */
  readonly onData?: (snapshot: BooksSnapshot) => void;
  /** Fetch the eBook catalogue and the user's saved books and downloads. Default true. */
  readonly loadBooks?: boolean;
  /** Fetch e-reader devices and SMTP status. Default true. */
  readonly loadEreaders?: boolean;
  /** Feed or tab to start on; default 'new'. Lets a remounted page resume where the user left. */
  readonly initialMode?: BooksTabMode;
  /** Search text to start with; default empty. */
  readonly initialQuery?: string;
}

export function useBooks(
  active: boolean,
  csrfToken: string | null,
  userId: number | null,
  options: UseBooksOptions = {},
): UseBooksResult {
  const featureKey = options.featureKey ?? '';
  const { onData } = options;
  const initialMode = options.initialMode ?? 'new';
  const initialQuery = options.initialQuery ?? '';
  const kept = usableBooksSnapshot(options.initial, featureKey);
  const keptList = reusableBooksList(kept, initialMode, initialQuery);
  const loadBooks = options.loadBooks ?? true;
  const loadEreaders = options.loadEreaders ?? true;
  const [mode, setModeState] = useState<BooksTabMode>(initialMode);
  const modeRef = useRef<BooksTabMode>(mode);
  modeRef.current = mode;
  const [query, setQueryState] = useState<string>(initialQuery);
  const [bookmarks, setBookmarks] = useState<BookBookmark[]>(kept?.bookmarks ?? []);
  const [downloads, setDownloads] = useState<BookDownloadRecord[]>(kept?.downloads ?? []);
  const [smtpConfigured, setSmtpConfigured] = useState<boolean>(kept?.smtpConfigured ?? false);
  const [ereaderDevices, setEreaderDevices] = useState<EreaderDevice[]>(kept?.ereaderDevices ?? []);
  const [ereaderMutating, setEreaderMutating] = useState<boolean>(false);
  const [sendingBookId, setSendingBookId] = useState<number | null>(null);
  const [sendFeedback, setSendFeedback] = useState<string | null>(null);
  const [listFor, setListFor] = useState<{ mode: BooksTabMode; query: string } | null>(
    keptList ? { mode: initialMode, query: initialQuery.trim() } : null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [catalogErrorDismissed, setCatalogErrorDismissed] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [activityTick, setActivityTick] = useState<number>(0);
  const freshNextRef = useRef<boolean>(false);

  const activeFeed: BookFeed = mode === 'hot' || mode === 'all' ? mode : 'new';
  const isFeedMode = mode === 'new' || mode === 'hot' || mode === 'all';

  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.map((item) => item.bookId)),
    [bookmarks],
  );

  const fetchBooksPage = useCallback(
    async ({ query: q, cursor, signal }: CatalogPageRequest): Promise<BooksCatalogPage> => {
      const fresh = cursor === null && freshNextRef.current;
      if (fresh) {
        freshNextRef.current = false;
      }
      const res = await fetchBooks(
        {
          feed: activeFeed,
          query: q,
          offset: cursor ?? 0,
          ...(fresh ? { fresh: true } : {}),
        },
        fetchWithSignal(signal),
      );
      return {
        items: res.books,
        hasMore: res.hasMore,
        configured: res.configured,
        nextOffset: res.nextOffset,
        fetchedQuery: q,
      };
    },
    [activeFeed],
  );

  const paged = usePagedCatalog<BookItem, BooksCatalogPage>({
    fetchPage: fetchBooksPage,
    query,
    debounceMs: 280,
    trimQuery: true,
    refreshKey: reloadTick,
    getKey: (book) => String(book.id),
    loadError: 'Unable to load books.',
    loadMoreError: 'Unable to load more books.',
    getNextCursor: (result) => result.nextOffset,
    enabled: active && userId !== null && loadBooks,
    allowEmptyQuery: isFeedMode,
    initial:
      keptList && kept
        ? {
            items: keptList,
            configured: kept.configured,
            hasMore: kept.hasMore,
            cursor: kept.nextOffset,
            query: initialQuery,
          }
        : undefined,
    onFirstPage: (result) => {
      setListFor({ mode: modeRef.current, query: result.fetchedQuery });
    },
  });

  useEffect(() => {
    if (paged.loading) {
      setActionError(null);
      setCatalogErrorDismissed(false);
    }
  }, [paged.loading]);

  useEffect(() => {
    if (!active || userId === null) {
      return;
    }
    let cancelled = false;
    if (loadBooks) {
      fetchBookActivity()
        .then((activity) => {
          if (!cancelled) {
            setBookmarks(activity.bookmarks);
            setDownloads(activity.downloads);
          }
        })
        .catch((err: unknown) => {
          // Non-fatal; the catalogue still works without saved books and downloads.
          console.warn('Failed to load book activity', err);
        });
    }
    if (loadEreaders) {
      fetchEreaderSettings()
        .then((settings) => {
          if (!cancelled) {
            setSmtpConfigured(settings.smtpConfigured);
            setEreaderDevices(settings.devices);
          }
        })
        .catch((err: unknown) => {
          // Non-fatal; sending to an e-reader is simply not offered.
          console.warn('Failed to load e-reader settings', err);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [active, userId, activityTick, reloadTick, loadBooks, loadEreaders]);

  useEffect(() => {
    if (!onData) {
      return;
    }
    onData({
      featureKey,
      mode,
      query,
      listMode: listFor?.mode ?? mode,
      listQuery: listFor?.query ?? query.trim(),
      configured: paged.configured,
      books: paged.items,
      hasMore: paged.hasMore,
      nextOffset: paged.cursor,
      bookmarks,
      downloads,
      smtpConfigured,
      ereaderDevices,
    });
    // A list not yet fetched for the current mode and query must not be labelled as if it were.
  }, [
    onData,
    featureKey,
    mode,
    query,
    listFor,
    paged.configured,
    paged.items,
    paged.hasMore,
    paged.cursor,
    bookmarks,
    downloads,
    smtpConfigured,
    ereaderDevices,
  ]);

  const setMode = useCallback((nextMode: BooksTabMode): void => {
    setModeState(nextMode);
  }, []);

  const setQuery = useCallback((nextQuery: string): void => {
    setQueryState(nextQuery);
  }, []);

  const refresh = useCallback((): void => {
    freshNextRef.current = true;
    setReloadTick((n) => n + 1);
  }, []);

  const refreshActivity = useCallback((): void => {
    setActivityTick((n) => n + 1);
  }, []);

  const loadMore = useCallback((): void => {
    if (paged.cursor === null) {
      return;
    }
    paged.loadMore();
  }, [paged.cursor, paged.loadMore]);

  const removeBookmarkById = useCallback(
    async (bookId: number): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      await deleteBookBookmark(bookId, csrfToken);
      setBookmarks((prev) => prev.filter((item) => item.bookId !== bookId));
    },
    [csrfToken],
  );

  const toggleBookmark = useCallback(
    async (book: BookItem): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      if (bookmarkedIds.has(book.id)) {
        await deleteBookBookmark(book.id, csrfToken);
        setBookmarks((prev) => prev.filter((item) => item.bookId !== book.id));
      } else {
        const saved = await saveBookBookmark(
          {
            bookId: book.id,
            title: book.title,
            authors: book.authors,
            hasCover: book.hasCover,
            formats: book.formats,
          },
          csrfToken,
        );
        setBookmarks((prev) => [saved, ...prev.filter((item) => item.bookId !== saved.bookId)]);
      }
    },
    [csrfToken, bookmarkedIds],
  );

  const addEreaderDevice = useCallback(
    async (input: CreateEreaderDeviceRequest): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      setEreaderMutating(true);
      setActionError(null);
      setCatalogErrorDismissed(true);
      try {
        const device = await createEreaderDevice(input, csrfToken);
        setEreaderDevices((prev) => [
          device,
          ...prev.map((item) => (device.isDefault ? { ...item, isDefault: false } : item)),
        ]);
      } catch (err: unknown) {
        setActionError(messageOf(err, 'Unable to save e-reader device.'));
        throw err;
      } finally {
        setEreaderMutating(false);
      }
    },
    [csrfToken],
  );

  const removeEreaderDevice = useCallback(
    async (id: number): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      setEreaderMutating(true);
      setActionError(null);
      setCatalogErrorDismissed(true);
      try {
        await deleteEreaderDevice(id, csrfToken);
        setEreaderDevices((prev) => prev.filter((item) => item.id !== id));
      } catch (err: unknown) {
        setActionError(messageOf(err, 'Unable to remove e-reader device.'));
      } finally {
        setEreaderMutating(false);
      }
    },
    [csrfToken],
  );

  const sendToEreader = useCallback(
    async (
      book: { id: number; title: string; authors: readonly string[] },
      format: BookFormat,
      deviceId?: number,
    ): Promise<void> => {
      if (!csrfToken || sendingBookId !== null) {
        return;
      }
      setSendingBookId(book.id);
      setActionError(null);
      setCatalogErrorDismissed(true);
      setSendFeedback(null);
      try {
        const res = await sendBookToEreader(
          book.id,
          {
            format,
            deviceId,
            title: book.title,
            authors: [...book.authors],
          },
          csrfToken,
        );
        setSendFeedback(
          `Sent "${book.title}" (${res.format.toUpperCase()}) to ${res.deviceLabel}`,
        );
        setActivityTick((n) => n + 1);
      } catch (err: unknown) {
        setActionError(messageOf(err, 'Unable to send book to e-reader.'));
      } finally {
        setSendingBookId(null);
      }
    },
    [csrfToken, sendingBookId],
  );

  const clearSendFeedback = useCallback((): void => {
    setSendFeedback(null);
  }, []);

  const loading = paged.loading && !paged.loadingMore;
  const error = actionError ?? (catalogErrorDismissed ? null : paged.error);

  return {
    configured: paged.configured,
    mode,
    query,
    books: paged.items,
    bookmarks,
    bookmarkedIds,
    downloads,
    smtpConfigured,
    ereaderDevices,
    ereaderMutating,
    sendingBookId,
    sendFeedback,
    hasMore: paged.hasMore,
    loading,
    loadingMore: paged.loadingMore,
    error,
    setMode,
    setQuery,
    refresh,
    refreshActivity,
    loadMore,
    toggleBookmark,
    removeBookmarkById,
    addEreaderDevice,
    removeEreaderDevice,
    sendToEreader,
    clearSendFeedback,
  };
}
