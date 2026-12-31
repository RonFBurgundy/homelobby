import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Library, Search } from 'lucide-react';
import type { MusicLibraryAlbum, MusicLibraryArtist, MusicLibraryTrack } from '@homelobby/shared';
import {
  fetchMusicLibraryAlbum,
  fetchMusicLibraryAlbums,
  fetchMusicLibraryArtist,
  fetchMusicLibraryArtists,
} from '../../services';
import {
  OnboardingBanner,
  ViewOptionsGroup,
  ViewOptionsPills,
  ViewToolbar,
  cardGridClass,
  useDensity,
  useToast,
} from '../ui';
import {
  MusicLibraryAlbumCard,
  MusicLibraryAlbumModal,
  MusicLibraryArtistCard,
  MusicLibraryArtistModal,
  MusicLibraryGrid,
} from './musicLibrary/MusicLibraryParts';

type Mode = 'recent' | 'albums' | 'artists';

const MODES: ReadonlyArray<{ readonly id: Mode; readonly label: string }> = [
  { id: 'recent', label: 'Recently added' },
  { id: 'albums', label: 'Albums A-Z' },
  { id: 'artists', label: 'Artists A-Z' },
];

const PAGE_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 300;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

const albumKey = (a: MusicLibraryAlbum): string => `${a.sourceId}:${a.id}`;
const artistKey = (a: MusicLibraryArtist): string => `${a.sourceId}:${a.id}`;

export interface MusicLibraryViewProps {
  readonly csrfToken?: string | null;
  /** Leaves out the page's own search box; the host's search bar does the searching. */
  readonly hideSearch?: boolean;
}

export function MusicLibraryView({
  csrfToken = null,
  hideSearch = false,
}: MusicLibraryViewProps = {}): JSX.Element {
  const density = useDensity();
  const toast = useToast();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const searchId = useId();
  const [mode, setMode] = useState<Mode>('recent');
  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [albums, setAlbums] = useState<MusicLibraryAlbum[]>([]);
  const [artists, setArtists] = useState<MusicLibraryArtist[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [album, setAlbum] = useState<MusicLibraryAlbum | null>(null);
  const [tracks, setTracks] = useState<MusicLibraryTrack[]>([]);
  const [artist, setArtist] = useState<MusicLibraryArtist | null>(null);
  const [artistAlbums, setArtistAlbums] = useState<MusicLibraryAlbum[]>([]);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  const fetchPage = useCallback(
    async (pageIndex: number) => {
      if (mode === 'artists') {
        const result = await fetchMusicLibraryArtists({ q: debouncedQuery, page: pageIndex, limit: PAGE_SIZE });
        return { configured: result.configured, hasMore: result.hasMore, albums: [], artists: result.items };
      }
      const result = await fetchMusicLibraryAlbums({
        q: debouncedQuery,
        page: pageIndex,
        limit: PAGE_SIZE,
        sort: mode === 'recent' ? 'recent' : 'name',
      });
      return { configured: result.configured, hasMore: result.hasMore, albums: result.items, artists: [] };
    },
    [mode, debouncedQuery],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchPage(0)
      .then((result) => {
        if (cancelled) return;
        setAlbums(result.albums);
        setArtists(result.artists);
        setConfigured(result.configured);
        setHasMore(result.hasMore);
        setPage(0);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err, 'Unable to load the music library.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchPage, refreshTick]);

  const loadMore = useCallback((): void => {
    const nextPage = page + 1;
    setLoading(true);
    void fetchPage(nextPage)
      .then((result) => {
        setAlbums((prev) => {
          const seen = new Set(prev.map(albumKey));
          return [...prev, ...result.albums.filter((a) => !seen.has(albumKey(a)))];
        });
        setArtists((prev) => {
          const seen = new Set(prev.map(artistKey));
          return [...prev, ...result.artists.filter((a) => !seen.has(artistKey(a)))];
        });
        setHasMore(result.hasMore);
        setPage(nextPage);
      })
      .catch((err: unknown) => setError(messageOf(err, 'Unable to load more.')))
      .finally(() => setLoading(false));
  }, [fetchPage, page]);

  const openAlbum = useCallback((entry: MusicLibraryAlbum): void => {
    setArtist(null);
    setAlbum(entry);
    setTracks([]);
    setDetailLoading(true);
    setDetailError(null);
    void fetchMusicLibraryAlbum(entry.sourceId, entry.id)
      .then((detail) => setTracks(detail.tracks))
      .catch((err: unknown) => setDetailError(messageOf(err, 'Unable to load tracks.')))
      .finally(() => setDetailLoading(false));
  }, []);

  const openArtist = useCallback((entry: MusicLibraryArtist): void => {
    setAlbum(null);
    setArtist(entry);
    setArtistAlbums([]);
    setDetailLoading(true);
    setDetailError(null);
    void fetchMusicLibraryArtist(entry.sourceId, entry.id)
      .then((detail) => setArtistAlbums(detail.albums))
      .catch((err: unknown) => setDetailError(messageOf(err, 'Unable to load albums.')))
      .finally(() => setDetailLoading(false));
  }, []);

  const closeDetail = useCallback((): void => {
    setAlbum(null);
    setArtist(null);
  }, []);

  const gridClass = cardGridClass(density, 'poster');
  const empty = mode === 'artists' ? artists.length === 0 : albums.length === 0;

  useEffect(() => {
    if (error && !empty) {
      toast.error(error);
    }
  }, [error, empty, toast]);

  useEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [mode]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        filtersActiveCount={mode !== 'recent' ? 1 : 0}
        filters={
          <ViewOptionsGroup title="Show">
            <ViewOptionsPills
              items={MODES}
              activeId={mode}
              onSelect={(id) => setMode(id as Mode)}
              ariaLabel="Music library view"
            />
          </ViewOptionsGroup>
        }
        right={
          hideSearch ? undefined : (
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <label htmlFor={searchId} className="sr-only">
                Search the music library
              </label>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <input
                id={searchId}
                name="musicLibrarySearch"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={mode === 'artists' ? 'Search artists…' : 'Search albums…'}
                className="h-8 w-full rounded-ctl border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
              />
            </div>
          )
        }
        onRefresh={() => setRefreshTick((n) => n + 1)}
        refreshing={loading}
        refreshLabel="Refresh music library"
      />

      <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto pt-4">
        <div className="mb-4 empty:hidden">
          <OnboardingBanner placement="music-library" csrfToken={csrfToken} />
        </div>
        {error && empty ? (
          <div role="alert" className="mb-4 rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
            {error}
          </div>
        ) : null}
        {mode === 'artists' && artists.length > 0 ? (
          <MusicLibraryGrid
            items={artists}
            gridClass={gridClass}
            keyOf={artistKey}
            render={(entry) => <MusicLibraryArtistCard artist={entry} onOpen={openArtist} />}
          />
        ) : null}
        {mode !== 'artists' && albums.length > 0 ? (
          <MusicLibraryGrid
            items={albums}
            gridClass={gridClass}
            keyOf={albumKey}
            render={(entry) => (
              <MusicLibraryAlbumCard album={entry} onOpen={openAlbum} onOpenArtist={openArtist} />
            )}
          />
        ) : null}
        {empty && !loading && !error ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center text-xs text-ink-muted">
            <Library className="h-8 w-8 text-amber/60" aria-hidden="true" />
            <p>
              {configured === false
                ? 'No music library is available.'
                : debouncedQuery
                  ? 'Nothing in the music library matches your search.'
                  : 'The music library is empty.'}
            </p>
          </div>
        ) : null}
        {loading && empty ? (
          <p className="text-xs text-ink-muted" role="status">
            Loading music library…
          </p>
        ) : null}
        {hasMore && !loading ? (
          <div className="mt-4 flex justify-center">
            <button type="button" onClick={loadMore} className="tape-deck-btn h-9 px-4 text-xs">
              Load more
            </button>
          </div>
        ) : null}
      </div>

      {album ? (
        <MusicLibraryAlbumModal
          album={album}
          tracks={tracks}
          loading={detailLoading}
          error={detailError}
          csrfToken={csrfToken}
          onOpenArtist={openArtist}
          onClose={closeDetail}
        />
      ) : null}
      {artist ? (
        <MusicLibraryArtistModal
          artist={artist}
          albums={artistAlbums}
          loading={detailLoading}
          error={detailError}
          csrfToken={csrfToken}
          onOpenAlbum={openAlbum}
          onClose={closeDetail}
        />
      ) : null}
    </div>
  );
}
