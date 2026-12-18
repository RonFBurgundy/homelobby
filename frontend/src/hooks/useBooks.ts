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

export interface UseBooksOptions {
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
  const loadBooks = options.loadBooks ?? true;
  const loadEreaders = options.loadEreaders ?? true;
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [mode, setModeState] = useState<BooksTabMode>(options.initialMode ?? 'new');
  const [query, setQueryState] = useState<string>(options.initialQuery ?? '');
  const [debouncedQuery, setDebouncedQuery] = useState<string>((options.initialQuery ?? '').trim());
  const [books, setBooks] = useState<BookItem[]>([]);
  const [bookmarks, setBookmarks] = useState<BookBookmark[]>([]);
  const [downloads, setDownloads] = useState<BookDownloadRecord[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState<boolean>(false);
  const [ereaderDevices, setEreaderDevices] = useState<EreaderDevice[]>([]);
  const [ereaderMutating, setEreaderMutating] = useState<boolean>(false);
  const [sendingBookId, setSendingBookId] = useState<number | null>(null);
  const [sendFeedback, setSendFeedback] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [activityTick, setActivityTick] = useState<number>(0);

  const requestSeqRef = useRef<number>(0);

  const activeFeed: BookFeed = mode === 'hot' || mode === 'all' ? mode : 'new';
  const isFeedMode = mode === 'new' || mode === 'hot' || mode === 'all';

  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.map((item) => item.bookId)),
    [bookmarks],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 280);
    return () => {
      window.clearTimeout(timer);
    };
  }, [query]);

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
    if (!active || userId === null || !loadBooks || (!isFeedMode && debouncedQuery.length === 0)) {
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    fetchBooks({ feed: activeFeed, query: debouncedQuery, offset: 0 })
      .then((res) => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setBooks(res.books);
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load books.');
        setLoading(false);
      });
  }, [active, userId, loadBooks, activeFeed, isFeedMode, debouncedQuery, reloadTick]);

  const setMode = useCallback((nextMode: BooksTabMode): void => {
    setModeState(nextMode);
  }, []);

  const setQuery = useCallback((nextQuery: string): void => {
    setQueryState(nextQuery);
  }, []);

  const refresh = useCallback((): void => {
    setReloadTick((n) => n + 1);
  }, []);

  const refreshActivity = useCallback((): void => {
    setActivityTick((n) => n + 1);
  }, []);

  const loadMore = useCallback((): void => {
    if (!active || userId === null || !hasMore || nextOffset === null || loadingMore || loading) {
      return;
    }

    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setError(null);

    fetchBooks({ feed: activeFeed, query: debouncedQuery, offset: nextOffset })
      .then((res) => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        setBooks((prev) => {
          const existingIds = new Set(prev.map((item) => item.id));
          const uniqueNext = res.books.filter((item) => !existingIds.has(item.id));
          return [...prev, ...uniqueNext];
        });
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load more books.');
        setLoadingMore(false);
      });
  }, [active, userId, hasMore, nextOffset, loadingMore, loading, activeFeed, debouncedQuery]);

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
      setError(null);
      try {
        const device = await createEreaderDevice(input, csrfToken);
        setEreaderDevices((prev) => [
          device,
          ...prev.map((item) => (device.isDefault ? { ...item, isDefault: false } : item)),
        ]);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to save e-reader device.');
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
      setError(null);
      try {
        await deleteEreaderDevice(id, csrfToken);
        setEreaderDevices((prev) => prev.filter((item) => item.id !== id));
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to remove e-reader device.');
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
      setError(null);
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
        setError(err instanceof Error ? err.message : 'Unable to send book to e-reader.');
      } finally {
        setSendingBookId(null);
      }
    },
    [csrfToken, sendingBookId],
  );

  const clearSendFeedback = useCallback((): void => {
    setSendFeedback(null);
  }, []);

  return {
    configured,
    mode,
    query,
    books,
    bookmarks,
    bookmarkedIds,
    downloads,
    smtpConfigured,
    ereaderDevices,
    ereaderMutating,
    sendingBookId,
    sendFeedback,
    hasMore,
    loading,
    loadingMore,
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
