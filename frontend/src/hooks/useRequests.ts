import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BookRequestKind,
  BookRequestRecord,
  BookSearchResult,
  MediaFeed,
  MusicDiscoveryItem,
  MusicFeed,
  MusicItemType,
  SeerrMediaItem,
} from '@homelobby/shared';
import {
  deleteBookRequestById,
  fetchBookRequests,
  fetchMediaDiscover,
  fetchMusicDiscover,
  postBookRequest,
  postMediaRequest,
  postMusicRequest,
  searchRequestableBooks,
} from '../services';

export type RequestDomain = 'media' | 'music' | 'books';

export interface UseRequestsResult {
  readonly domain: RequestDomain;
  readonly setDomain: (domain: RequestDomain) => void;
  // Media (Seerr)
  readonly mediaConfigured: boolean | null;
  readonly mediaFeed: MediaFeed;
  readonly mediaQuery: string;
  readonly mediaItems: SeerrMediaItem[];
  readonly mediaLoading: boolean;
  readonly mediaError: string | null;
  readonly requestingMediaKey: string | null;
  readonly setMediaFeed: (feed: MediaFeed) => void;
  readonly setMediaQuery: (query: string) => void;
  readonly refreshMedia: () => void;
  readonly requestMedia: (item: SeerrMediaItem) => Promise<void>;
  // Music (TrackSeerr)
  readonly musicConfigured: boolean | null;
  readonly musicFeed: MusicFeed;
  readonly musicType: MusicItemType;
  readonly musicQuery: string;
  readonly musicItems: MusicDiscoveryItem[];
  readonly musicLoading: boolean;
  readonly musicError: string | null;
  readonly requestingMusicId: string | null;
  readonly setMusicFeed: (feed: MusicFeed) => void;
  readonly setMusicType: (type: MusicItemType) => void;
  readonly setMusicQuery: (query: string) => void;
  readonly refreshMusic: () => void;
  readonly requestMusic: (item: MusicDiscoveryItem) => Promise<void>;
  // Books & Audiobooks (Home Lobby Approval Gate + Optional Shelfmark)
  readonly bookQuery: string;
  readonly bookSearchResults: BookSearchResult[];
  readonly bookRequests: BookRequestRecord[];
  readonly shelfmarkUrl: string | null;
  readonly bookLoading: boolean;
  readonly bookError: string | null;
  readonly requestingBookKey: string | null;
  readonly setBookQuery: (query: string) => void;
  readonly refreshBooks: () => void;
  readonly requestBook: (item: BookSearchResult, kind: BookRequestKind) => Promise<void>;
  readonly removeBookRequest: (id: number) => Promise<void>;
}

export function useRequests(
  active: boolean,
  csrfToken: string | null,
  userId: number | null,
): UseRequestsResult {
  const [domain, setDomain] = useState<RequestDomain>('media');

  // Seerr state
  const [mediaConfigured, setMediaConfigured] = useState<boolean | null>(null);
  const [mediaFeed, setMediaFeed] = useState<MediaFeed>('trending');
  const [mediaQuery, setMediaQuery] = useState<string>('');
  const [debouncedMediaQuery, setDebouncedMediaQuery] = useState<string>('');
  const [mediaItems, setMediaItems] = useState<SeerrMediaItem[]>([]);
  const [mediaLoading, setMediaLoading] = useState<boolean>(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [requestingMediaKey, setRequestingMediaKey] = useState<string | null>(null);
  const [mediaReloadTick, setMediaReloadTick] = useState<number>(0);
  const mediaSeqRef = useRef<number>(0);

  // TrackSeerr state
  const [musicConfigured, setMusicConfigured] = useState<boolean | null>(null);
  const [musicFeed, setMusicFeed] = useState<MusicFeed>('trending');
  const [musicType, setMusicType] = useState<MusicItemType>('album');
  const [musicQuery, setMusicQuery] = useState<string>('');
  const [debouncedMusicQuery, setDebouncedMusicQuery] = useState<string>('');
  const [musicItems, setMusicItems] = useState<MusicDiscoveryItem[]>([]);
  const [musicLoading, setMusicLoading] = useState<boolean>(false);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [requestingMusicId, setRequestingMusicId] = useState<string | null>(null);
  const [musicReloadTick, setMusicReloadTick] = useState<number>(0);
  const musicSeqRef = useRef<number>(0);

  // Books & Audiobooks state
  const [bookQuery, setBookQuery] = useState<string>('');
  const [debouncedBookQuery, setDebouncedBookQuery] = useState<string>('');
  const [bookSearchResults, setBookSearchResults] = useState<BookSearchResult[]>([]);
  const [bookRequests, setBookRequests] = useState<BookRequestRecord[]>([]);
  const [shelfmarkUrl, setShelfmarkUrl] = useState<string | null>(null);
  const [bookLoading, setBookLoading] = useState<boolean>(false);
  const [bookError, setBookError] = useState<string | null>(null);
  const [requestingBookKey, setRequestingBookKey] = useState<string | null>(null);
  const [bookReloadTick, setBookReloadTick] = useState<number>(0);
  const bookSeqRef = useRef<number>(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedBookQuery(bookQuery.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [bookQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedMediaQuery(mediaQuery.trim()), 280);
    return () => window.clearTimeout(timer);
  }, [mediaQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedMusicQuery(musicQuery.trim()), 280);
    return () => window.clearTimeout(timer);
  }, [musicQuery]);

  useEffect(() => {
    if (!active || userId === null || domain !== 'media') {
      return;
    }
    const seq = ++mediaSeqRef.current;
    setMediaLoading(true);
    setMediaError(null);

    fetchMediaDiscover({ feed: mediaFeed, query: debouncedMediaQuery, page: 1 })
      .then((res) => {
        if (mediaSeqRef.current !== seq) {
          return;
        }
        setMediaConfigured(res.configured);
        setMediaItems(res.results);
        setMediaLoading(false);
      })
      .catch((err: unknown) => {
        if (mediaSeqRef.current !== seq) {
          return;
        }
        setMediaError(err instanceof Error ? err.message : 'Unable to load media.');
        setMediaLoading(false);
      });
  }, [active, userId, domain, mediaFeed, debouncedMediaQuery, mediaReloadTick]);

  useEffect(() => {
    if (!active || userId === null || domain !== 'music') {
      return;
    }
    const seq = ++musicSeqRef.current;
    setMusicLoading(true);
    setMusicError(null);

    fetchMusicDiscover({ feed: musicFeed, query: debouncedMusicQuery, type: musicType })
      .then((res) => {
        if (musicSeqRef.current !== seq) {
          return;
        }
        setMusicConfigured(res.configured);
        setMusicItems(res.items);
        setMusicLoading(false);
      })
      .catch((err: unknown) => {
        if (musicSeqRef.current !== seq) {
          return;
        }
        setMusicError(err instanceof Error ? err.message : 'Unable to load music.');
        setMusicLoading(false);
      });
  }, [active, userId, domain, musicFeed, musicType, debouncedMusicQuery, musicReloadTick]);

  const refreshMedia = useCallback((): void => {
    setMediaReloadTick((n) => n + 1);
  }, []);

  const refreshMusic = useCallback((): void => {
    setMusicReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!active || userId === null || domain !== 'books') {
      return;
    }
    let cancelled = false;
    fetchBookRequests()
      .then((res) => {
        if (!cancelled) {
          setBookRequests(res.requests);
          setShelfmarkUrl(res.shelfmarkUrl);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setBookError(err instanceof Error ? err.message : 'Unable to load book requests.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, userId, domain, bookReloadTick]);

  useEffect(() => {
    if (!active || userId === null || domain !== 'books') {
      return;
    }
    if (debouncedBookQuery.length === 0) {
      setBookSearchResults([]);
      setBookLoading(false);
      return;
    }
    const seq = ++bookSeqRef.current;
    setBookLoading(true);
    setBookError(null);

    searchRequestableBooks(debouncedBookQuery)
      .then((res) => {
        if (bookSeqRef.current !== seq) {
          return;
        }
        setBookSearchResults(res.results);
        setBookLoading(false);
      })
      .catch((err: unknown) => {
        if (bookSeqRef.current !== seq) {
          return;
        }
        setBookError(err instanceof Error ? err.message : 'Unable to search books.');
        setBookLoading(false);
      });
  }, [active, userId, domain, debouncedBookQuery, bookReloadTick]);

  const refreshBooks = useCallback((): void => {
    setBookReloadTick((n) => n + 1);
  }, []);

  const requestBook = useCallback(
    async (item: BookSearchResult, kind: BookRequestKind): Promise<void> => {
      if (!csrfToken) {
        setBookError('Session CSRF token missing. Please refresh.');
        return;
      }
      const key = `${item.externalId}:${kind}`;
      setRequestingBookKey(key);
      setBookError(null);
      try {
        const created = await postBookRequest(
          {
            kind,
            externalId: item.externalId,
            title: item.title,
            authors: item.authors,
            publishYear: item.publishYear,
            isbn: item.isbn,
            coverUrl: item.coverUrl,
            provider: item.provider ?? null,
            seriesName: item.seriesName ?? null,
            seriesPosition: item.seriesPosition ?? null,
            sourceUrl: item.sourceUrl ?? null,
            note: '',
          },
          csrfToken,
        );
        setBookRequests((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      } catch (err: unknown) {
        setBookError(err instanceof Error ? err.message : 'Unable to submit book request.');
      } finally {
        setRequestingBookKey(null);
      }
    },
    [csrfToken],
  );

  const removeBookRequest = useCallback(
    async (id: number): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      setBookError(null);
      try {
        await deleteBookRequestById(id, csrfToken);
        setBookRequests((prev) => prev.filter((r) => r.id !== id));
      } catch (err: unknown) {
        setBookError(err instanceof Error ? err.message : 'Unable to remove request.');
      }
    },
    [csrfToken],
  );

  const requestMedia = useCallback(
    async (item: SeerrMediaItem): Promise<void> => {
      if (!csrfToken) {
        setMediaError('Session CSRF token missing. Please refresh.');
        return;
      }
      const key = `${item.mediaType}:${item.id}`;
      setRequestingMediaKey(key);
      setMediaError(null);
      try {
        const res = await postMediaRequest(
          { mediaType: item.mediaType, mediaId: item.id },
          csrfToken,
        );
        setMediaItems((prev) =>
          prev.map((entry) =>
            entry.id === item.id && entry.mediaType === item.mediaType
              ? { ...entry, status: res.status }
              : entry,
          ),
        );
      } catch (err: unknown) {
        setMediaError(err instanceof Error ? err.message : 'Unable to submit request.');
      } finally {
        setRequestingMediaKey(null);
      }
    },
    [csrfToken],
  );

  const requestMusic = useCallback(
    async (item: MusicDiscoveryItem): Promise<void> => {
      if (!csrfToken) {
        setMusicError('Session CSRF token missing. Please refresh.');
        return;
      }
      setRequestingMusicId(item.id);
      setMusicError(null);
      try {
        const res = await postMusicRequest(
          {
            itemType: item.itemType,
            title: item.title,
            artist: item.artist || 'Unknown Artist',
            album: item.album,
            coverUrl: item.coverUrl,
            releaseDate: item.releaseDate,
            foreignId: item.id,
          },
          csrfToken,
        );
        setMusicItems((prev) =>
          prev.map((entry) =>
            entry.id === item.id
              ? { ...entry, status: 'requested', requestStatus: res.status }
              : entry,
          ),
        );
      } catch (err: unknown) {
        setMusicError(err instanceof Error ? err.message : 'Unable to submit music request.');
      } finally {
        setRequestingMusicId(null);
      }
    },
    [csrfToken],
  );

  return {
    domain,
    setDomain,
    mediaConfigured,
    mediaFeed,
    mediaQuery,
    mediaItems,
    mediaLoading,
    mediaError,
    requestingMediaKey,
    setMediaFeed,
    setMediaQuery,
    refreshMedia,
    requestMedia,
    musicConfigured,
    musicFeed,
    musicType,
    musicQuery,
    musicItems,
    musicLoading,
    musicError,
    requestingMusicId,
    setMusicFeed,
    setMusicType,
    setMusicQuery,
    refreshMusic,
    requestMusic,
    bookQuery,
    bookSearchResults,
    bookRequests,
    shelfmarkUrl,
    bookLoading,
    bookError,
    requestingBookKey,
    setBookQuery,
    refreshBooks,
    requestBook,
    removeBookRequest,
  };
}
