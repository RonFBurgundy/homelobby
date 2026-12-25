import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateMediaRequest,
  CreateMediaRequestResponse,
  MediaRequestType,
  SeerrDiscoverRow,
  SeerrGenre,
  SeerrIssueRecord,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrRequestRecord,
} from '@homelobby/shared';
import { fetchMediaDiscover } from '../services/api';
import {
  cancelSeerrRequest,
  fetchSeerrGenreDiscover,
  fetchSeerrGenres,
  fetchSeerrHome,
  fetchSeerrMediaDetail,
  fetchSeerrMyIssues,
  fetchSeerrRequests,
  submitSeerrMediaRequest,
} from '../services/seerrApi';

export type SeerrSubView = 'discover' | 'my_requests' | 'issues';
export type SeerrRequestFilter = 'all' | 'pending' | 'approved' | 'processing' | 'available';

export interface SelectedSeerrItem {
  readonly mediaType: MediaRequestType;
  readonly id: number;
}

export interface UseSeerrRequestsResult {
  readonly subView: SeerrSubView;
  readonly setSubView: (view: SeerrSubView) => void;
  readonly configured: boolean | null;
  readonly homeRows: SeerrDiscoverRow[];
  readonly searchQuery: string;
  readonly setSearchQuery: (query: string) => void;
  readonly searchResults: SeerrMediaItem[];
  readonly searchPage: number;
  readonly searchTotalPages: number;
  readonly hasMoreSearch: boolean;
  readonly loadingMoreSearch: boolean;
  readonly loadMoreSearch: () => void;
  readonly loading: boolean;
  readonly error: string | null;
  readonly selectedItem: SelectedSeerrItem | null;
  readonly detail: SeerrMediaDetail | null;
  readonly detailLoading: boolean;
  readonly detailError: string | null;
  readonly submittingRequest: boolean;
  readonly requests: SeerrRequestRecord[];
  readonly requestsLoading: boolean;
  readonly requestsError: string | null;
  readonly seerrUrl: string | null;
  readonly requestFilter: SeerrRequestFilter;
  readonly setRequestFilter: (filter: SeerrRequestFilter) => void;
  readonly busyRequestId: number | null;
  readonly genreMediaType: MediaRequestType;
  readonly setGenreMediaType: (mediaType: MediaRequestType) => void;
  readonly genres: SeerrGenre[];
  readonly genresLoading: boolean;
  readonly selectedGenre: SeerrGenre | null;
  readonly genreResults: SeerrMediaItem[];
  readonly genreLoading: boolean;
  readonly loadingMoreGenre: boolean;
  readonly hasMoreGenre: boolean;
  readonly selectGenre: (genre: SeerrGenre) => void;
  readonly clearGenre: () => void;
  readonly loadMoreGenre: () => void;
  readonly issues: SeerrIssueRecord[];
  readonly issuesLoading: boolean;
  readonly issuesError: string | null;
  readonly openDetail: (item: SelectedSeerrItem) => void;
  readonly closeDetail: () => void;
  readonly requestMedia: (input: CreateMediaRequest) => Promise<CreateMediaRequestResponse | null>;
  readonly cancelRequest: (id: number) => Promise<void>;
  readonly refresh: () => void;
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
}

export function useSeerrRequests(
  active: boolean,
  csrfToken: string | null,
  userId: number | null,
): UseSeerrRequestsResult {
  const [subView, setSubView] = useState<SeerrSubView>('discover');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [homeRows, setHomeRows] = useState<SeerrDiscoverRow[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SeerrMediaItem[]>([]);
  const [searchPage, setSearchPage] = useState<number>(1);
  const [searchTotalPages, setSearchTotalPages] = useState<number>(0);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedItem, setSelectedItem] = useState<SelectedSeerrItem | null>(null);
  const [detail, setDetail] = useState<SeerrMediaDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [submittingRequest, setSubmittingRequest] = useState<boolean>(false);

  const [requests, setRequests] = useState<SeerrRequestRecord[]>([]);
  const [requestsLoading, setRequestsLoading] = useState<boolean>(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [seerrUrl, setSeerrUrl] = useState<string | null>(null);
  const [requestFilter, setRequestFilter] = useState<SeerrRequestFilter>('all');
  const [busyRequestId, setBusyRequestId] = useState<number | null>(null);

  const [genreMediaType, setGenreMediaTypeState] = useState<MediaRequestType>('movie');
  const [genres, setGenres] = useState<SeerrGenre[]>([]);
  const [genresLoading, setGenresLoading] = useState<boolean>(false);
  const [selectedGenre, setSelectedGenre] = useState<SeerrGenre | null>(null);
  const [genreResults, setGenreResults] = useState<SeerrMediaItem[]>([]);
  const [genrePage, setGenrePage] = useState<number>(1);
  const [genreTotalPages, setGenreTotalPages] = useState<number>(0);
  const [genreLoading, setGenreLoading] = useState<boolean>(false);
  const [loadingMoreGenre, setLoadingMoreGenre] = useState<boolean>(false);

  const [issues, setIssues] = useState<SeerrIssueRecord[]>([]);
  const [issuesLoading, setIssuesLoading] = useState<boolean>(false);
  const [issuesError, setIssuesError] = useState<string | null>(null);

  const [reloadTick, setReloadTick] = useState<number>(0);

  const discoverSeqRef = useRef<number>(0);
  const freshHomeRef = useRef<boolean>(false);
  const detailSeqRef = useRef<number>(0);
  const requestsSeqRef = useRef<number>(0);
  const genresSeqRef = useRef<number>(0);
  const genreDiscoverSeqRef = useRef<number>(0);
  const issuesSeqRef = useRef<number>(0);

  // Reset all state when userId changes
  useEffect(() => {
    discoverSeqRef.current += 1;
    detailSeqRef.current += 1;
    requestsSeqRef.current += 1;
    genresSeqRef.current += 1;
    genreDiscoverSeqRef.current += 1;
    issuesSeqRef.current += 1;

    setSubView('discover');
    setConfigured(null);
    setHomeRows([]);
    setSearchQuery('');
    setDebouncedSearchQuery('');
    setSearchResults([]);
    setSearchPage(1);
    setSearchTotalPages(0);
    setLoadingMoreSearch(false);
    setLoading(false);
    setError(null);
    setSelectedItem(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError(null);
    setSubmittingRequest(false);
    setRequests([]);
    setRequestsLoading(false);
    setRequestsError(null);
    setSeerrUrl(null);
    setRequestFilter('all');
    setBusyRequestId(null);
    setGenreMediaTypeState('movie');
    setGenres([]);
    setGenresLoading(false);
    setSelectedGenre(null);
    setGenreResults([]);
    setGenrePage(1);
    setGenreTotalPages(0);
    setGenreLoading(false);
    setLoadingMoreGenre(false);
    setIssues([]);
    setIssuesLoading(false);
    setIssuesError(null);
  }, [userId]);

  // Debounce search query (280ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Load home rows or search results in Discover sub-view
  useEffect(() => {
    if (!active || userId === null || subView !== 'discover') {
      return;
    }

    const seq = ++discoverSeqRef.current;
    setLoading(true);
    setLoadingMoreSearch(false);
    setError(null);

    if (debouncedSearchQuery.length > 0) {
      fetchMediaDiscover({ query: debouncedSearchQuery, page: 1 })
        .then((res) => {
          if (discoverSeqRef.current !== seq) {
            return;
          }
          setConfigured(res.configured);
          setSearchResults(res.results);
          setSearchPage(res.page);
          setSearchTotalPages(res.totalPages);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (discoverSeqRef.current !== seq) {
            return;
          }
          setError(getErrorMessage(err, 'Failed to search media'));
          setLoading(false);
        });
      return;
    }

    const fresh = freshHomeRef.current;
    freshHomeRef.current = false;
    fetchSeerrHome(fresh ? { fresh: true } : undefined)
      .then((res) => {
        if (discoverSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setHomeRows(res.rows);
        setSearchResults([]);
        setSearchPage(1);
        setSearchTotalPages(0);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (discoverSeqRef.current !== seq) {
          return;
        }
        setError(getErrorMessage(err, 'Failed to load media discovery'));
        setLoading(false);
      });
  }, [active, userId, subView, debouncedSearchQuery, reloadTick]);

  // Load requests in My Requests sub-view
  useEffect(() => {
    if (!active || userId === null || subView !== 'my_requests') {
      return;
    }

    const seq = ++requestsSeqRef.current;
    setRequestsLoading(true);
    setRequestsError(null);

    fetchSeerrRequests({ filter: requestFilter })
      .then((res) => {
        if (requestsSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setRequests(res.requests);
        setSeerrUrl(res.seerrUrl ?? null);
        setRequestsLoading(false);
      })
      .catch((err: unknown) => {
        if (requestsSeqRef.current !== seq) {
          return;
        }
        setRequestsError(getErrorMessage(err, 'Failed to load requests'));
        setRequestsLoading(false);
      });
  }, [active, userId, subView, requestFilter, reloadTick]);

  // Load genres for Discover genre strip
  useEffect(() => {
    if (!active || userId === null || subView !== 'discover') {
      return;
    }

    const seq = ++genresSeqRef.current;
    setGenresLoading(true);
    fetchSeerrGenres(genreMediaType)
      .then((res) => {
        if (genresSeqRef.current !== seq) {
          return;
        }
        setGenres(res.genres);
        setGenresLoading(false);
      })
      .catch(() => {
        if (genresSeqRef.current !== seq) {
          return;
        }
        setGenres([]);
        setGenresLoading(false);
      });
  }, [active, userId, subView, genreMediaType, reloadTick]);

  // Load paginated results for selected genre
  useEffect(() => {
    if (!active || userId === null || subView !== 'discover' || !selectedGenre) {
      return;
    }

    const seq = ++genreDiscoverSeqRef.current;
    setGenreLoading(true);
    setLoadingMoreGenre(false);
    setError(null);

    fetchSeerrGenreDiscover(genreMediaType, selectedGenre.id, 1)
      .then((res) => {
        if (genreDiscoverSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setGenreResults(res.results);
        setGenrePage(res.page);
        setGenreTotalPages(res.totalPages);
        setGenreLoading(false);
      })
      .catch((err: unknown) => {
        if (genreDiscoverSeqRef.current !== seq) {
          return;
        }
        setError(getErrorMessage(err, 'Failed to load genre results'));
        setGenreLoading(false);
      });
  }, [active, userId, subView, genreMediaType, selectedGenre, reloadTick]);

  // Load issues in My Issues sub-view
  useEffect(() => {
    if (!active || userId === null || subView !== 'issues') {
      return;
    }

    const seq = ++issuesSeqRef.current;
    setIssuesLoading(true);
    setIssuesError(null);

    fetchSeerrMyIssues()
      .then((res) => {
        if (issuesSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setIssues(res.issues);
        setIssuesLoading(false);
      })
      .catch((err: unknown) => {
        if (issuesSeqRef.current !== seq) {
          return;
        }
        setIssuesError(getErrorMessage(err, 'Failed to load issues'));
        setIssuesLoading(false);
      });
  }, [active, userId, subView, reloadTick]);

  const loadDetail = useCallback((item: SelectedSeerrItem) => {
    const seq = ++detailSeqRef.current;
    setDetailLoading(true);
    setDetailError(null);

    fetchSeerrMediaDetail(item.mediaType, item.id)
      .then((res) => {
        if (detailSeqRef.current !== seq) {
          return;
        }
        setDetail(res);
        setDetailLoading(false);
      })
      .catch((err: unknown) => {
        if (detailSeqRef.current !== seq) {
          return;
        }
        setDetailError(getErrorMessage(err, 'Failed to load media details'));
        setDetailLoading(false);
      });
  }, []);

  const openDetail = useCallback(
    (item: SelectedSeerrItem) => {
      setSelectedItem(item);
      setDetail(null);
      loadDetail(item);
    },
    [loadDetail],
  );

  const closeDetail = useCallback(() => {
    detailSeqRef.current += 1;
    setSelectedItem(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError(null);
  }, []);

  const hasMoreSearch =
    debouncedSearchQuery.length > 0 && searchPage < searchTotalPages;

  const loadMoreSearch = useCallback(() => {
    if (
      !active ||
      userId === null ||
      subView !== 'discover' ||
      debouncedSearchQuery.length === 0 ||
      loading ||
      loadingMoreSearch ||
      searchPage >= searchTotalPages
    ) {
      return;
    }

    const seq = discoverSeqRef.current;
    setLoadingMoreSearch(true);
    setError(null);

    fetchMediaDiscover({ query: debouncedSearchQuery, page: searchPage + 1 })
      .then((res) => {
        if (discoverSeqRef.current !== seq) {
          return;
        }
        setSearchResults((prev) => {
          const seen = new Set(prev.map((item) => `${item.mediaType}:${item.id}`));
          const next = [...prev];
          for (const item of res.results) {
            const key = `${item.mediaType}:${item.id}`;
            if (!seen.has(key)) {
              seen.add(key);
              next.push(item);
            }
          }
          return next;
        });
        setSearchPage(res.page);
        setSearchTotalPages(res.totalPages);
        setLoadingMoreSearch(false);
      })
      .catch((err: unknown) => {
        if (discoverSeqRef.current !== seq) {
          return;
        }
        setError(getErrorMessage(err, 'Failed to load more search results'));
        setLoadingMoreSearch(false);
      });
  }, [
    active,
    userId,
    subView,
    debouncedSearchQuery,
    loading,
    loadingMoreSearch,
    searchPage,
    searchTotalPages,
  ]);

  const setGenreMediaType = useCallback((mediaType: MediaRequestType) => {
    setGenreMediaTypeState((prev) => {
      if (prev === mediaType) {
        return prev;
      }
      genreDiscoverSeqRef.current += 1;
      setSelectedGenre(null);
      setGenreResults([]);
      setGenrePage(1);
      setGenreTotalPages(0);
      setGenreLoading(false);
      setLoadingMoreGenre(false);
      return mediaType;
    });
  }, []);

  const selectGenre = useCallback((genre: SeerrGenre) => {
    setSelectedGenre(genre);
    setGenreResults([]);
    setGenrePage(1);
    setGenreTotalPages(0);
  }, []);

  const clearGenre = useCallback(() => {
    genreDiscoverSeqRef.current += 1;
    setSelectedGenre(null);
    setGenreResults([]);
    setGenrePage(1);
    setGenreTotalPages(0);
    setGenreLoading(false);
    setLoadingMoreGenre(false);
  }, []);

  const hasMoreGenre = selectedGenre !== null && genrePage < genreTotalPages;

  const loadMoreGenre = useCallback(() => {
    if (
      !active ||
      userId === null ||
      subView !== 'discover' ||
      !selectedGenre ||
      genreLoading ||
      loadingMoreGenre ||
      genrePage >= genreTotalPages
    ) {
      return;
    }

    const seq = genreDiscoverSeqRef.current;
    setLoadingMoreGenre(true);
    setError(null);

    fetchSeerrGenreDiscover(genreMediaType, selectedGenre.id, genrePage + 1)
      .then((res) => {
        if (genreDiscoverSeqRef.current !== seq) {
          return;
        }
        setGenreResults((prev) => {
          const seen = new Set(prev.map((item) => `${item.mediaType}:${item.id}`));
          const next = [...prev];
          for (const item of res.results) {
            const key = `${item.mediaType}:${item.id}`;
            if (!seen.has(key)) {
              seen.add(key);
              next.push(item);
            }
          }
          return next;
        });
        setGenrePage(res.page);
        setGenreTotalPages(res.totalPages);
        setLoadingMoreGenre(false);
      })
      .catch((err: unknown) => {
        if (genreDiscoverSeqRef.current !== seq) {
          return;
        }
        setError(getErrorMessage(err, 'Failed to load more genre results'));
        setLoadingMoreGenre(false);
      });
  }, [
    active,
    userId,
    subView,
    selectedGenre,
    genreMediaType,
    genreLoading,
    loadingMoreGenre,
    genrePage,
    genreTotalPages,
  ]);

  const refresh = useCallback(() => {
    freshHomeRef.current = true;
    setReloadTick((tick) => tick + 1);
  }, []);

  const requestMedia = useCallback(
    async (input: CreateMediaRequest): Promise<CreateMediaRequestResponse | null> => {
      if (!csrfToken) {
        setError('Missing CSRF token. Please refresh the page.');
        return null;
      }
      setSubmittingRequest(true);
      setError(null);
      try {
        const res = await submitSeerrMediaRequest(input, csrfToken);
        setReloadTick((tick) => tick + 1);
        if (
          selectedItem &&
          selectedItem.mediaType === input.mediaType &&
          selectedItem.id === input.mediaId
        ) {
          loadDetail(selectedItem);
        }
        return res;
      } catch (err: unknown) {
        setError(getErrorMessage(err, 'Failed to submit media request'));
        return null;
      } finally {
        setSubmittingRequest(false);
      }
    },
    [csrfToken, selectedItem, loadDetail],
  );

  const cancelRequest = useCallback(
    async (id: number): Promise<void> => {
      if (!csrfToken) {
        setRequestsError('Missing CSRF token. Please refresh the page.');
        return;
      }
      setBusyRequestId(id);
      setRequestsError(null);
      try {
        await cancelSeerrRequest(id, csrfToken);
        setReloadTick((tick) => tick + 1);
      } catch (err: unknown) {
        setRequestsError(getErrorMessage(err, 'Failed to cancel request'));
      } finally {
        setBusyRequestId(null);
      }
    },
    [csrfToken],
  );

  return {
    subView,
    setSubView,
    configured,
    homeRows,
    searchQuery,
    setSearchQuery,
    searchResults,
    searchPage,
    searchTotalPages,
    hasMoreSearch,
    loadingMoreSearch,
    loadMoreSearch,
    loading,
    error,
    selectedItem,
    detail,
    detailLoading,
    detailError,
    submittingRequest,
    requests,
    requestsLoading,
    requestsError,
    seerrUrl,
    requestFilter,
    setRequestFilter,
    busyRequestId,
    genreMediaType,
    setGenreMediaType,
    genres,
    genresLoading,
    selectedGenre,
    genreResults,
    genreLoading,
    loadingMoreGenre,
    hasMoreGenre,
    selectGenre,
    clearGenre,
    loadMoreGenre,
    issues,
    issuesLoading,
    issuesError,
    openDetail,
    closeDetail,
    requestMedia,
    cancelRequest,
    refresh,
  };
}
