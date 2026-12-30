import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateMusicPlaylistRequest,
  CreateMusicRequest,
  MusicAccountResponse,
  MusicDetailResponse,
  MusicDiscoveryItem,
  MusicDiscoveryRow,
  MusicLayoutRow,
  MusicPlaylist,
  MusicPlaylistTrack,
  MusicRequestRecord,
  CreateMusicRequestResponse,
} from '@homelobby/shared';
import { ApiError, postMusicRequest } from '../services/api';
import {
  createMusicPlaylist,
  deleteMusicPlaylist,
  describeBatchResult,
  fetchMusicAccount,
  fetchMusicDetail,
  fetchMusicForMe,
  fetchMusicLayout,
  fetchMusicPlaylists,
  fetchMusicPlaylistTracks,
  fetchMusicRequests,
  postMusicBatchRequest,
  requestPlaylistTrack,
  refreshMusicForMe,
  searchMusicUnified,
  toggleMusicPlaylistEnabled,
  updateMusicLayout,
} from '../services/trackseerrApi';

export type TrackseerrSubTab = 'discover' | 'requests' | 'playlists' | 'concerts' | 'mixes' | 'account';

export interface PlaylistTracksTotals {
  readonly total: number | null;
  readonly missing: number | null;
  readonly synced: boolean | null;
}

export interface UnifiedMusicSearchState {
  readonly artists: MusicDiscoveryItem[];
  readonly albums: MusicDiscoveryItem[];
  readonly tracks: MusicDiscoveryItem[];
}

const EMPTY_UNIFIED_SEARCH: UnifiedMusicSearchState = {
  artists: [],
  albums: [],
  tracks: [],
};

export interface UseTrackseerrRequestsResult {
  readonly subTab: TrackseerrSubTab;
  readonly setSubTab: (tab: TrackseerrSubTab) => void;
  readonly configured: boolean | null;
  readonly rows: MusicDiscoveryRow[];
  readonly searchQuery: string;
  readonly setSearchQuery: (query: string) => void;
  readonly unifiedSearch: UnifiedMusicSearchState;
  readonly loading: boolean;
  readonly error: string | null;
  readonly refresh: () => void;

  // For-Me focus & row layout
  readonly focusedRowKey: string | null;
  readonly setFocusedRowKey: (key: string | null) => void;
  readonly layoutRows: MusicLayoutRow[];
  readonly layoutOpen: boolean;
  readonly setLayoutOpen: (open: boolean) => void;
  readonly layoutSaving: boolean;
  readonly loadLayout: () => Promise<void>;
  readonly saveLayout: (rows: Array<{ key: string; hidden: boolean }>) => Promise<void>;
  readonly refreshRecommendations: () => Promise<void>;

  // Detail modal state
  readonly detail: MusicDetailResponse | null;
  readonly detailLoading: boolean;
  readonly detailError: string | null;
  readonly openDetail: (kind: 'album' | 'artist', id: string) => void;
  readonly closeDetail: () => void;

  // Requests state
  readonly requests: MusicRequestRecord[];
  readonly requestsLoading: boolean;
  readonly requestingId: string | null;
  /** Resolves false when the request did not go through. */
  readonly submitRequest: (item: MusicDiscoveryItem) => Promise<boolean>;
  /**
   * `playlistId` marks a playlist-track request: a 409 (already in library or requested) then
   * becomes an info message and refreshes that playlist instead of surfacing as an error.
   */
  readonly submitCustomRequest: (
    input: CreateMusicRequest,
    key: string,
    playlistId?: string,
  ) => Promise<CreateMusicRequestResponse | boolean>;
  /** Refetches the open detail window without blanking it. */
  readonly reloadDetail: () => void;
  readonly batchRequesting: boolean;
  readonly submitBatchRequest: (items: CreateMusicRequest[]) => Promise<boolean>;

  // Playlists state
  readonly playlists: MusicPlaylist[];
  readonly playlistsLoading: boolean;
  readonly playlistMutating: boolean;
  readonly playlistFeedback: string | null;
  readonly clearPlaylistFeedback: () => void;
  readonly selectedPlaylistId: string | null;
  readonly playlistTracks: MusicPlaylistTrack[];
  readonly playlistTracksTotals: PlaylistTracksTotals | null;
  readonly playlistTracksLoading: boolean;
  readonly selectPlaylist: (id: string) => void;
  readonly addPlaylist: (input: CreateMusicPlaylistRequest) => Promise<boolean>;
  readonly togglePlaylist: (playlistId: string, enabled: boolean) => Promise<void>;
  readonly removePlaylist: (playlistId: string) => Promise<void>;
  readonly trackseerrUrl: string | null;

  // Account state
  readonly account: MusicAccountResponse | null;
  readonly accountLoading: boolean;
}

function markItemRequested(item: MusicDiscoveryItem, status: string): MusicDiscoveryItem {
  return {
    ...item,
    status: 'requested',
    requestStatus: status,
  };
}

export function useTrackseerrRequests(
  active: boolean,
  csrfToken: string | null,
  userId: number | null,
): UseTrackseerrRequestsResult {
  const [subTab, setSubTab] = useState<TrackseerrSubTab>('playlists');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [rows, setRows] = useState<MusicDiscoveryRow[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  const [unifiedSearch, setUnifiedSearch] = useState<UnifiedMusicSearchState>(EMPTY_UNIFIED_SEARCH);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  // For-Me focus & row layout
  const [focusedRowKey, setFocusedRowKey] = useState<string | null>(null);
  const [layoutRows, setLayoutRows] = useState<MusicLayoutRow[]>([]);
  const [layoutOpen, setLayoutOpen] = useState<boolean>(false);
  const [layoutSaving, setLayoutSaving] = useState<boolean>(false);

  // Detail modal
  const [detail, setDetail] = useState<MusicDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Requests
  const [requests, setRequests] = useState<MusicRequestRecord[]>([]);
  const [requestsLoading, setRequestsLoading] = useState<boolean>(false);
  const [requestingId, setRequestingId] = useState<string | null>(null);
  const [batchRequesting, setBatchRequesting] = useState<boolean>(false);

  // Playlists
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [playlistsLoading, setPlaylistsLoading] = useState<boolean>(false);
  const [playlistMutating, setPlaylistMutating] = useState<boolean>(false);
  const [playlistFeedback, setPlaylistFeedback] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<MusicPlaylistTrack[]>([]);
  const [playlistTracksTotals, setPlaylistTracksTotals] = useState<PlaylistTracksTotals | null>(null);
  const [playlistTracksLoading, setPlaylistTracksLoading] = useState<boolean>(false);
  const [trackseerrUrl, setTrackseerrUrl] = useState<string | null>(null);

  // Account
  const [account, setAccount] = useState<MusicAccountResponse | null>(null);
  const [accountLoading, setAccountLoading] = useState<boolean>(false);

  // Sequence refs to guard against stale responses
  const discoverSeqRef = useRef<number>(0);
  const detailSeqRef = useRef<number>(0);
  const requestsSeqRef = useRef<number>(0);
  const playlistsSeqRef = useRef<number>(0);
  const playlistTracksSeqRef = useRef<number>(0);
  const selectedPlaylistIdRef = useRef<string | null>(null);
  selectedPlaylistIdRef.current = selectedPlaylistId;
  const accountSeqRef = useRef<number>(0);

  // Reset state when userId changes
  useEffect(() => {
    discoverSeqRef.current += 1;
    detailSeqRef.current += 1;
    requestsSeqRef.current += 1;
    playlistsSeqRef.current += 1;
    playlistTracksSeqRef.current += 1;
    accountSeqRef.current += 1;

    setConfigured(null);
    setRows([]);
    setUnifiedSearch(EMPTY_UNIFIED_SEARCH);
    setFocusedRowKey(null);
    setLayoutRows([]);
    setLayoutOpen(false);
    setLayoutSaving(false);
    setLoading(false);
    setError(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError(null);
    setRequests([]);
    setRequestsLoading(false);
    setPlaylists([]);
    setPlaylistsLoading(false);
    setPlaylistMutating(false);
    setPlaylistFeedback(null);
    setSelectedPlaylistId(null);
    setPlaylistTracks([]);
    setPlaylistTracksTotals(null);
    setPlaylistTracksLoading(false);
    setTrackseerrUrl(null);
    setAccount(null);
    setAccountLoading(false);
  }, [userId]);

  // Debounce search query (280ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Discover: For Me rows vs. search
  useEffect(() => {
    if (!active || userId === null || subTab !== 'discover') {
      return;
    }
    const seq = ++discoverSeqRef.current;
    setLoading(true);
    setError(null);

    if (debouncedSearchQuery.length > 0) {
      searchMusicUnified(debouncedSearchQuery)
        .then((res) => {
          if (discoverSeqRef.current !== seq) {
            return;
          }
          setConfigured(res.configured);
          setUnifiedSearch({
            artists: res.artists,
            albums: res.albums,
            tracks: res.tracks,
          });
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (discoverSeqRef.current !== seq) {
            return;
          }
          setError(err instanceof Error ? err.message : 'Unable to search music.');
          setLoading(false);
        });
    } else {
      fetchMusicForMe()
        .then((res) => {
          if (discoverSeqRef.current !== seq) {
            return;
          }
          setConfigured(res.configured);
          setRows(res.rows);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (discoverSeqRef.current !== seq) {
            return;
          }
          setError(err instanceof Error ? err.message : 'Unable to load music recommendations.');
          setLoading(false);
        });
    }
  }, [active, userId, subTab, debouncedSearchQuery, reloadTick]);

  // Requests tab
  useEffect(() => {
    if (!active || userId === null || subTab !== 'requests') {
      return;
    }
    const seq = ++requestsSeqRef.current;
    setRequestsLoading(true);
    setError(null);

    fetchMusicRequests()
      .then((res) => {
        if (requestsSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setRequests(res.requests);
        if (res.trackseerrUrl) {
          setTrackseerrUrl(res.trackseerrUrl);
        }
        setRequestsLoading(false);
      })
      .catch((err: unknown) => {
        if (requestsSeqRef.current !== seq) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load music requests.');
        setRequestsLoading(false);
      });
  }, [active, userId, subTab, reloadTick]);

  // Playlists tab
  useEffect(() => {
    if (!active || userId === null || subTab !== 'playlists') {
      return;
    }
    const seq = ++playlistsSeqRef.current;
    setPlaylistsLoading(true);
    setError(null);

    fetchMusicPlaylists()
      .then((res) => {
        if (playlistsSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setPlaylists(res.playlists);
        setTrackseerrUrl(res.trackseerrUrl);
        setPlaylistsLoading(false);
      })
      .catch((err: unknown) => {
        if (playlistsSeqRef.current !== seq) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load playlists.');
        setPlaylistsLoading(false);
      });
  }, [active, userId, subTab, reloadTick]);

  // Account tab
  useEffect(() => {
    if (!active || userId === null || subTab !== 'account') {
      return;
    }
    const seq = ++accountSeqRef.current;
    setAccountLoading(true);
    setError(null);

    fetchMusicAccount()
      .then((res) => {
        if (accountSeqRef.current !== seq) {
          return;
        }
        setConfigured(res.configured);
        setAccount(res);
        setTrackseerrUrl(res.trackseerrUrl);
        setAccountLoading(false);
      })
      .catch((err: unknown) => {
        if (accountSeqRef.current !== seq) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load TrackSeerr account.');
        setAccountLoading(false);
      });
  }, [active, userId, subTab, reloadTick]);

  const refresh = useCallback((): void => {
    setReloadTick((n) => n + 1);
  }, []);

  const loadLayout = useCallback(async (): Promise<void> => {
    setError(null);
    setLayoutOpen(true);
    try {
      const res = await fetchMusicLayout();
      setLayoutRows(res.rows);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load Discover row layout.');
    }
  }, []);

  const saveLayout = useCallback(
    async (nextRows: Array<{ key: string; hidden: boolean }>): Promise<void> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return;
      }
      setLayoutSaving(true);
      setError(null);
      try {
        const res = await updateMusicLayout({ rows: nextRows }, csrfToken);
        setLayoutRows(res.rows);
        setLayoutOpen(false);
        setReloadTick((n) => n + 1);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to save Discover row layout.');
      } finally {
        setLayoutSaving(false);
      }
    },
    [csrfToken],
  );

  const refreshRecommendations = useCallback(async (): Promise<void> => {
    if (!csrfToken) {
      setError('Session CSRF token missing. Please refresh.');
      return;
    }
    const seq = ++discoverSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      await refreshMusicForMe(csrfToken);
      const res = await fetchMusicForMe();
      if (discoverSeqRef.current !== seq) {
        return;
      }
      setConfigured(res.configured);
      setRows(res.rows);
    } catch (err: unknown) {
      if (discoverSeqRef.current !== seq) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to refresh music recommendations.');
    } finally {
      if (discoverSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [csrfToken]);

  const reloadDetail = useCallback((): void => {
    if (detail === null) return;
    const seq = ++detailSeqRef.current;
    fetchMusicDetail(detail.kind, detail.id)
      .then((res) => {
        if (detailSeqRef.current === seq) setDetail(res);
      })
      .catch((err: unknown) => {
        if (detailSeqRef.current !== seq) return;
        setDetailError(err instanceof Error ? err.message : 'Unable to load music details.');
      });
  }, [detail]);

  const openDetail = useCallback((kind: 'album' | 'artist', id: string): void => {
    const seq = ++detailSeqRef.current;
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);

    fetchMusicDetail(kind, id)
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
        setDetailError(err instanceof Error ? err.message : 'Unable to load music details.');
        setDetailLoading(false);
      });
  }, []);

  const closeDetail = useCallback((): void => {
    detailSeqRef.current += 1;
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  }, []);

  const selectPlaylist = useCallback(
    (id: string): void => {
      if (selectedPlaylistId === id) {
        playlistTracksSeqRef.current += 1;
        setSelectedPlaylistId(null);
        setPlaylistTracks([]);
        setPlaylistTracksTotals(null);
        setPlaylistTracksLoading(false);
        return;
      }

      const seq = ++playlistTracksSeqRef.current;
      setSelectedPlaylistId(id);
      setPlaylistTracks([]);
      setPlaylistTracksTotals(null);
      setPlaylistTracksLoading(true);
      setError(null);

      fetchMusicPlaylistTracks(id)
        .then((res) => {
          if (playlistTracksSeqRef.current !== seq) {
            return;
          }
          setPlaylistTracks(res.tracks);
          setPlaylistTracksTotals({ total: res.total, missing: res.missing, synced: res.synced });
          setPlaylistTracksLoading(false);
        })
        .catch((err: unknown) => {
          if (playlistTracksSeqRef.current !== seq) {
            return;
          }
          setError(err instanceof Error ? err.message : 'Unable to load playlist tracks.');
          setPlaylistTracksLoading(false);
        });
    },
    [selectedPlaylistId],
  );

  const clearPlaylistFeedback = useCallback((): void => {
    setPlaylistFeedback(null);
  }, []);

  const addPlaylist = useCallback(
    async (input: CreateMusicPlaylistRequest): Promise<boolean> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return false;
      }
      setPlaylistMutating(true);
      setError(null);
      setPlaylistFeedback(null);
      try {
        const { playlist } = await createMusicPlaylist(input, csrfToken);
        setPlaylists((prev) => [
          playlist,
          ...prev.filter((existing) => existing.id !== playlist.id),
        ]);
        setPlaylistFeedback(`Added playlist "${playlist.name}".`);
        return true;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to add playlist.');
        return false;
      } finally {
        setPlaylistMutating(false);
      }
    },
    [csrfToken],
  );

  const togglePlaylist = useCallback(
    async (playlistId: string, enabled: boolean): Promise<void> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return;
      }
      setPlaylistMutating(true);
      setError(null);
      setPlaylistFeedback(null);
      try {
        await toggleMusicPlaylistEnabled(playlistId, enabled, csrfToken);
        setPlaylists((prev) =>
          prev.map((pl) => (pl.id === playlistId ? { ...pl, enabled } : pl)),
        );
        setPlaylistFeedback(enabled ? 'Playlist sync resumed.' : 'Playlist sync paused.');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to update playlist.');
      } finally {
        setPlaylistMutating(false);
      }
    },
    [csrfToken],
  );

  const removePlaylist = useCallback(
    async (playlistId: string): Promise<void> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return;
      }
      setPlaylistMutating(true);
      setError(null);
      setPlaylistFeedback(null);
      try {
        await deleteMusicPlaylist(playlistId, csrfToken);
        setPlaylists((prev) => prev.filter((pl) => pl.id !== playlistId));
        if (selectedPlaylistId === playlistId) {
          playlistTracksSeqRef.current += 1;
          setSelectedPlaylistId(null);
          setPlaylistTracks([]);
          setPlaylistTracksTotals(null);
          setPlaylistTracksLoading(false);
        }
        setPlaylistFeedback('Playlist deleted.');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to delete playlist.');
      } finally {
        setPlaylistMutating(false);
      }
    },
    [csrfToken, selectedPlaylistId],
  );

  const submitCustomRequest = useCallback(
    async (
      input: CreateMusicRequest,
      key: string,
      playlistId?: string,
    ): Promise<CreateMusicRequestResponse | boolean> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return false;
      }
      setRequestingId(key);
      setError(null);
      try {
        if (playlistId !== undefined) {
          const outcome = await requestPlaylistTrack(input, csrfToken, playlistId);
          if (outcome.status === 'requested') {
            return true;
          }
          setPlaylistFeedback(outcome.message);
          if (outcome.refreshed && selectedPlaylistIdRef.current === playlistId) {
            setPlaylistTracks(outcome.refreshed.tracks);
            setPlaylistTracksTotals({
              total: outcome.refreshed.total,
              missing: outcome.refreshed.missing,
              synced: outcome.refreshed.synced,
            });
          }
          if (outcome.refreshError) {
            setError(outcome.refreshError);
          }
          return false;
        }
        return await postMusicRequest(input, csrfToken);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to submit music request.');
        return false;
      } finally {
        setRequestingId(null);
      }
    },
    [csrfToken],
  );

  const submitBatchRequest = useCallback(
    async (items: CreateMusicRequest[]): Promise<boolean> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return false;
      }
      setBatchRequesting(true);
      setError(null);
      setPlaylistFeedback(null);
      try {
        const result = await postMusicBatchRequest(items, csrfToken);
        setPlaylistFeedback(describeBatchResult(result.requested, result.skipped));
        return true;
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 429) {
          setError("You've reached your request quota.");
        } else {
          setError(err instanceof Error ? err.message : 'Unable to submit music requests.');
        }
        return false;
      } finally {
        setBatchRequesting(false);
      }
    },
    [csrfToken],
  );

  const submitRequest = useCallback(
    async (item: MusicDiscoveryItem): Promise<boolean> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return false;
      }
      setRequestingId(item.id);
      setError(null);
      try {
        const res = await postMusicRequest(
          {
            itemType: item.itemType,
            title: item.title,
            artist: item.artist || 'Unknown artist',
            album: item.album,
            coverUrl: item.coverUrl,
            releaseDate: item.releaseDate,
            foreignId: item.id,
          },
          csrfToken,
        );
        setUnifiedSearch((prev) => ({
          artists: prev.artists.map((entry) =>
            entry.id === item.id ? markItemRequested(entry, res.status) : entry,
          ),
          albums: prev.albums.map((entry) =>
            entry.id === item.id ? markItemRequested(entry, res.status) : entry,
          ),
          tracks: prev.tracks.map((entry) =>
            entry.id === item.id ? markItemRequested(entry, res.status) : entry,
          ),
        }));
        setRows((prev) =>
          prev.map((row) => ({
            ...row,
            items: row.items.map((entry) =>
              entry.id === item.id ? markItemRequested(entry, res.status) : entry,
            ),
          })),
        );
        setDetail((prev) => {
          if (!prev) {
            return prev;
          }
          if (prev.kind === 'album' && prev.id === item.id) {
            return { ...prev, status: 'requested' };
          }
          return {
            ...prev,
            albums: prev.albums.map((entry) =>
              entry.id === item.id ? markItemRequested(entry, res.status) : entry,
            ),
          };
        });
        return true;
      } catch (err: unknown) {
        // The caller shows this one and marks the title requested.
        if (err instanceof ApiError && err.code === 'already_requested') throw err;
        setError(err instanceof Error ? err.message : 'Unable to submit music request.');
        return false;
      } finally {
        setRequestingId(null);
      }
    },
    [csrfToken],
  );

  return {
    subTab,
    setSubTab,
    configured,
    rows,
    searchQuery,
    setSearchQuery,
    unifiedSearch,
    loading,
    error,
    refresh,
    focusedRowKey,
    setFocusedRowKey,
    layoutRows,
    layoutOpen,
    setLayoutOpen,
    layoutSaving,
    loadLayout,
    saveLayout,
    refreshRecommendations,
    detail,
    detailLoading,
    detailError,
    openDetail,
    closeDetail,
    requests,
    requestsLoading,
    requestingId,
    submitRequest,
    submitCustomRequest,
    reloadDetail,
    batchRequesting,
    submitBatchRequest,
    playlists,
    playlistsLoading,
    playlistMutating,
    playlistFeedback,
    clearPlaylistFeedback,
    selectedPlaylistId,
    playlistTracks,
    playlistTracksTotals,
    playlistTracksLoading,
    selectPlaylist,
    addPlaylist,
    togglePlaylist,
    removePlaylist,
    trackseerrUrl,
    account,
    accountLoading,
  };
}
