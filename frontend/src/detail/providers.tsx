import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  BookRequestKind,
  ComicBook,
  ComicSeries,
  CreateMediaRequest,
  CreateMediaRequestResponse,
  CreateMusicRequest,
  MusicDetailResponse,
  MusicDiscoveryItem,
  PodcastEpisode,
  PodcastSummary,
  SeerrMediaDetail,
} from '@homelobby/shared';
import { AudiobookDetailModal, BookDetailModal, BookRequestModal } from '../components/media';
import { ComicSeriesDetailModal } from '../components/views/comics/ComicParts';
import { PodcastDetailModal } from '../components/views/podcasts/PodcastParts';
import { MusicDetailModal } from '../components/views/requests/MusicDetailModal';
import { RequestDetailModal } from '../components/views/requests/RequestDetailModal';
import { SeerrMediaDetailModal } from '../components/views/requests/SeerrMediaDetailModal';
import { fetchComicSeries } from '../services/comicsApi';
import { fetchPodcastDetail } from '../services/podcastsApi';
import { fetchSeerrMediaDetail, submitSeerrMediaRequest } from '../services/seerrApi';
import { fetchMusicDetail } from '../services/trackseerrApi';
import { setRequestsFocus } from '../navigation/requestsFocus';
import { REQUEST_DETAIL_PROVIDER, musicRef, requestItemFromSeed, seerrRef } from './refs';
import { findRequestSource, type RequestDetailSource } from './requestSources';
import { trackseerrPlaylistSource } from './trackseerrPlaylistSource';
import { createDetailRegistry, type DetailRegistry } from './registry';
import type { DetailContext, DetailProvider, DetailRef } from './types';

/** Host-view capabilities the built-in providers need; all optional-safe no-ops by default. */
export interface DefaultDetailDeps {
  /** Called after a request was submitted so the hosting view can reload its feeds. */
  readonly onChanged: () => void;
  readonly requestMusicItem: (item: MusicDiscoveryItem) => Promise<void>;
  readonly requestCustomMusic: (input: CreateMusicRequest, key: string) => Promise<boolean>;
  readonly musicRequestingId: string | null;
  readonly bookDiscoverCanRequest: boolean;
  readonly hasEbookTitle: (title: string) => boolean;
  readonly hasAudiobookTitle: (title: string) => boolean;
  /** True while the cross-format lookup for a title is unresolved (request buttons stay hidden). */
  readonly isEbookLookupPending: (title: string) => boolean;
  readonly isAudiobookLookupPending: (title: string) => boolean;
  /** Queues the cross-format lookup for a title whose detail just opened. */
  readonly ensureFormatLookup: (title: string) => void;
  /** Opens the library for a book kind; the detail is already closed when this runs. */
  readonly onOpenLibrary: (kind: BookRequestKind) => void;
  /**
   * Adapters for grouped requests, one per integration. Defaults to the built-in ones
   * (TrackSeerr playlists); a new integration adds an adapter here, nothing else.
   */
  readonly requestSources?: readonly RequestDetailSource[];
}

const DEFAULT_REQUEST_SOURCES: readonly RequestDetailSource[] = [trackseerrPlaylistSource];

const NOOP_DEPS: DefaultDetailDeps = {
  onChanged: () => undefined,
  requestMusicItem: async () => undefined,
  requestCustomMusic: async () => false,
  musicRequestingId: null,
  bookDiscoverCanRequest: true,
  hasEbookTitle: () => false,
  hasAudiobookTitle: () => false,
  isEbookLookupPending: () => false,
  isAudiobookLookupPending: () => false,
  ensureFormatLookup: () => undefined,
  onOpenLibrary: () => undefined,
};

/** Requests the cross-format lookup for the opened title before paint, whatever path opened it. */
function EnsureFormatLookup({
  title,
  ensure,
  children,
}: {
  readonly title: string;
  readonly ensure: (title: string) => void;
  readonly children: ReactNode;
}): JSX.Element {
  // Keyed on the title only: the host rebuilds `ensure` whenever lookups resolve, and re-running
  // it then would retry a failing lookup in a loop.
  const ensureRef = useRef(ensure);
  ensureRef.current = ensure;
  useLayoutEffect(() => {
    ensureRef.current(title);
  }, [title]);
  return <>{children}</>;
}

interface FetchState<T> {
  readonly data: T | null;
  readonly loading: boolean;
  readonly error: string | null;
}

function useLoaded<T>(load: () => Promise<T>, fallback: string, key: string): FetchState<T> {
  const [state, setState] = useState<FetchState<T>>({ data: null, loading: true, error: null });
  useEffect(() => {
    let cancelled = false;
    setState({ data: null, loading: true, error: null });
    void load()
      .then((data) => {
        if (!cancelled) setState({ data, loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ data: null, loading: false, error: err instanceof Error ? err.message : fallback });
        }
      });
    return () => {
      cancelled = true;
    };
    // `load` closes over `key`; reload only when the target changes.
  }, [key]);
  return state;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isBookItemSeed(value: unknown): value is BookItem {
  return isObject(value) && typeof value['id'] === 'number' && typeof value['title'] === 'string' && Array.isArray(value['formats']);
}

export function isAudiobookSeed(value: unknown): value is AudiobookItem {
  return isObject(value) && typeof value['id'] === 'string' && typeof value['libraryId'] === 'string' && typeof value['title'] === 'string';
}

export function isBookDiscoverSeed(value: unknown): value is BookDiscoverItem {
  return isObject(value) && typeof value['id'] === 'string' && typeof value['title'] === 'string' && Array.isArray(value['authors']) && 'provider' in value;
}

export function isComicSeriesSeed(value: unknown): value is ComicSeries {
  return (
    isObject(value) &&
    typeof value['sourceId'] === 'string' &&
    typeof value['id'] === 'string' &&
    typeof value['title'] === 'string' &&
    typeof value['bookCount'] === 'number'
  );
}

export function isPodcastSummarySeed(value: unknown): value is PodcastSummary {
  return (
    isObject(value) &&
    typeof value['sourceId'] === 'string' &&
    typeof value['id'] === 'string' &&
    typeof value['title'] === 'string' &&
    typeof value['episodeCount'] === 'number'
  );
}

function SeerrDetail({
  target,
  ctx,
  deps,
}: {
  readonly target: DetailRef;
  readonly ctx: DetailContext;
  readonly deps: DefaultDetailDeps;
}): JSX.Element {
  const mediaType = target.kind === 'tv' ? 'tv' : 'movie';
  const state = useLoaded<SeerrMediaDetail>(
    () => fetchSeerrMediaDetail(mediaType, Number(target.id)),
    'Failed to load details',
    `${mediaType}:${target.id}`,
  );
  const [submitting, setSubmitting] = useState<boolean>(false);
  const csrfToken = ctx.csrfToken;
  const submit = async (input: CreateMediaRequest): Promise<CreateMediaRequestResponse | null> => {
    if (!csrfToken) return null;
    setSubmitting(true);
    try {
      const res = await submitSeerrMediaRequest(input, csrfToken);
      deps.onChanged();
      return res;
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <SeerrMediaDetailModal
      open
      detail={state.data}
      loading={state.loading}
      error={state.error}
      submitting={submitting}
      onClose={ctx.onClose}
      onSubmitRequest={submit}
      onSelectRecommendation={(item) => ctx.openDetail(seerrRef(item.mediaType, item.id))}
      onViewRequest={ctx.onViewRequest}
    />
  );
}

function MusicDetail({
  target,
  ctx,
  deps,
}: {
  readonly target: DetailRef;
  readonly ctx: DetailContext;
  readonly deps: DefaultDetailDeps;
}): JSX.Element {
  const kind = target.kind === 'artist' ? 'artist' : 'album';
  const state = useLoaded<MusicDetailResponse>(
    () => fetchMusicDetail(kind, target.id),
    'Failed to load music details',
    `${kind}:${target.id}`,
  );
  return (
    <MusicDetailModal
      open
      detail={state.data}
      loading={state.loading}
      error={state.error}
      requestingId={deps.musicRequestingId}
      csrfToken={ctx.csrfToken}
      onClose={ctx.onClose}
      onOpenAlbum={(albumId) => ctx.openDetail(musicRef('album', albumId))}
      onOpenArtist={(artistId) => ctx.openDetail(musicRef('artist', artistId))}
      onRequestDiscoveryItem={deps.requestMusicItem}
      onRequestCustom={deps.requestCustomMusic}
      onViewRequest={ctx.onViewRequest}
    />
  );
}

function createSeerrProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'seerr',
    canOpen: (ref) =>
      ref.provider === 'seerr' &&
      (ref.kind === 'movie' || ref.kind === 'tv') &&
      Number(ref.id) > 0,
    render: (ref, ctx) => <SeerrDetail target={ref} ctx={ctx} deps={deps} />,
  };
}

function createTrackseerrProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'trackseerr',
    canOpen: (ref) =>
      ref.provider === 'trackseerr' && (ref.kind === 'album' || ref.kind === 'artist') && ref.id !== '',
    render: (ref, ctx) => <MusicDetail target={ref} ctx={ctx} deps={deps} />,
  };
}

function createCalibreProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'calibre-web',
    canOpen: (ref) => ref.provider === 'calibre-web' && ref.kind === 'book' && isBookItemSeed(ref.seed),
    render: (ref, ctx) => {
      if (!isBookItemSeed(ref.seed)) return null;
      const book = ref.seed;
      return (
        <EnsureFormatLookup title={book.title} ensure={deps.ensureFormatLookup}>
          <BookDetailModal
            book={book}
            onClose={ctx.onClose}
            onOpenAccount={() => ctx.onNavigate('account')}
            csrfToken={ctx.csrfToken}
            hasAudiobook={deps.hasAudiobookTitle(book.title)}
            audiobookLookupPending={deps.isAudiobookLookupPending(book.title)}
            onAudiobookRequested={deps.onChanged}
          />
        </EnsureFormatLookup>
      );
    },
  };
}

function createAudiobookshelfProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'audiobookshelf',
    canOpen: (ref) =>
      ref.provider === 'audiobookshelf' && ref.kind === 'audiobook' && isAudiobookSeed(ref.seed),
    render: (ref, ctx) => {
      if (!isAudiobookSeed(ref.seed)) return null;
      const item = ref.seed;
      return (
        <EnsureFormatLookup title={item.title} ensure={deps.ensureFormatLookup}>
          <AudiobookDetailModal
            item={item}
            onClose={ctx.onClose}
            csrfToken={ctx.csrfToken}
            hasEbook={deps.hasEbookTitle(item.title)}
            ebookLookupPending={deps.isEbookLookupPending(item.title)}
            onEbookRequested={deps.onChanged}
          />
        </EnsureFormatLookup>
      );
    },
  };
}

function createBookDiscoveryProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'book-discovery',
    canOpen: (ref) => ref.provider === 'book-discovery' && isBookDiscoverSeed(ref.seed),
    render: (ref, ctx) => {
      if (!isBookDiscoverSeed(ref.seed)) return null;
      const book = ref.seed;
      const existing = ctx.existingRequest;
      return (
        <EnsureFormatLookup title={book.title} ensure={deps.ensureFormatLookup}>
          <BookRequestModal
            book={book}
            csrfToken={ctx.csrfToken}
            canRequest={deps.bookDiscoverCanRequest}
            hasEbook={deps.hasEbookTitle(book.title)}
            hasAudiobook={deps.hasAudiobookTitle(book.title)}
            ebookLookupPending={deps.isEbookLookupPending(book.title)}
            audiobookLookupPending={deps.isAudiobookLookupPending(book.title)}
            onClose={ctx.onClose}
            onRequested={deps.onChanged}
            existingRequest={
              existing !== undefined && existing.book !== null
                ? {
                    kind: existing.book.kind,
                    status: existing.status,
                    onViewRequest: ctx.onViewRequest ?? ctx.onClose,
                    onOpenLibrary: () => {
                      const kind = existing.book?.kind;
                      ctx.onClose();
                      if (kind !== undefined) deps.onOpenLibrary(kind);
                    },
                  }
                : undefined
            }
          />
        </EnsureFormatLookup>
      );
    },
  };
}

function createRequestsProvider(deps: DefaultDetailDeps): DetailProvider {
  const sources = deps.requestSources ?? DEFAULT_REQUEST_SOURCES;
  return {
    id: REQUEST_DETAIL_PROVIDER,
    canOpen: (ref) =>
      ref.provider === REQUEST_DETAIL_PROVIDER &&
      (ref.kind === 'group' || ref.kind === 'track') &&
      requestItemFromSeed(ref.seed) !== null,
    render: (ref, ctx) => {
      const item = requestItemFromSeed(ref.seed);
      if (item === null) return null;
      return (
        <RequestDetailModal
          item={item}
          source={findRequestSource(sources, item)}
          csrfToken={ctx.csrfToken}
          onClose={ctx.onClose}
          onViewRequest={ctx.onViewRequest ?? (() => {
            ctx.onClose();
            ctx.onNavigate('requests');
          })}
          onOpenFocus={(source) => {
            const focus = source.focusFor?.(item) ?? null;
            ctx.onClose();
            if (focus !== null) {
              setRequestsFocus(focus);
            }
            ctx.onNavigate('requests');
          }}
        />
      );
    },
  };
}

function ComicDetail({
  seed,
  ctx,
}: {
  readonly seed: ComicSeries;
  readonly ctx: DetailContext;
}): JSX.Element {
  const [series, setSeries] = useState<ComicSeries>(seed);
  const [books, setBooks] = useState<ComicBook[]>([]);
  const [totalBooks, setTotalBooks] = useState<number>(seed.bookCount);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadBooks = useCallback(
    (offset: number): void => {
      setLoading(true);
      setError(null);
      void fetchComicSeries(seed.sourceId, seed.id, { offset, limit: 50 })
        .then((detail) => {
          setSeries(detail.series);
          setBooks((prev) => (offset === 0 ? detail.books : [...prev, ...detail.books]));
          setTotalBooks(detail.totalBooks);
          setHasMore(detail.hasMore);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Unable to load books.');
        })
        .finally(() => setLoading(false));
    },
    [seed.sourceId, seed.id],
  );

  useEffect(() => {
    setSeries(seed);
    setBooks([]);
    setTotalBooks(seed.bookCount);
    setHasMore(false);
    loadBooks(0);
  }, [seed, loadBooks]);

  return (
    <ComicSeriesDetailModal
      series={series}
      books={books}
      totalBooks={totalBooks}
      loading={loading}
      error={error}
      hasMore={hasMore}
      onLoadMore={() => loadBooks(books.length)}
      onClose={ctx.onClose}
    />
  );
}

function PodcastDetail({
  seed,
  ctx,
}: {
  readonly seed: PodcastSummary;
  readonly ctx: DetailContext;
}): JSX.Element {
  const [podcast, setPodcast] = useState<PodcastSummary>(seed);
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);
  const [totalEpisodes, setTotalEpisodes] = useState<number>(seed.episodeCount);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadEpisodes = useCallback(
    (offset: number): void => {
      setLoading(true);
      setError(null);
      void fetchPodcastDetail(seed.sourceId, seed.id, { offset, limit: 25 })
        .then((detail) => {
          setPodcast(detail.podcast);
          setEpisodes((prev) => (offset === 0 ? detail.episodes : [...prev, ...detail.episodes]));
          setTotalEpisodes(detail.totalEpisodes);
          setHasMore(detail.hasMore);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Unable to load episodes.');
        })
        .finally(() => setLoading(false));
    },
    [seed.sourceId, seed.id],
  );

  useEffect(() => {
    setPodcast(seed);
    setEpisodes([]);
    setTotalEpisodes(seed.episodeCount);
    setHasMore(false);
    loadEpisodes(0);
  }, [seed, loadEpisodes]);

  return (
    <PodcastDetailModal
      podcast={podcast}
      episodes={episodes}
      totalEpisodes={totalEpisodes}
      loading={loading}
      error={error}
      hasMore={hasMore}
      onLoadMore={() => loadEpisodes(episodes.length)}
      onClose={ctx.onClose}
    />
  );
}

function createComicsProvider(): DetailProvider {
  return {
    id: 'comics',
    canOpen: (ref) => ref.provider === 'comics' && ref.kind === 'series' && isComicSeriesSeed(ref.seed),
    render: (ref, ctx) => {
      if (!isComicSeriesSeed(ref.seed)) return null;
      return <ComicDetail seed={ref.seed} ctx={ctx} />;
    },
  };
}

function createPodcastsProvider(): DetailProvider {
  return {
    id: 'podcasts',
    canOpen: (ref) =>
      ref.provider === 'podcasts' && ref.kind === 'podcast' && isPodcastSummarySeed(ref.seed),
    render: (ref, ctx) => {
      if (!isPodcastSummarySeed(ref.seed)) return null;
      return <PodcastDetail seed={ref.seed} ctx={ctx} />;
    },
  };
}

/** Registry with the built-in providers (Seerr, TrackSeerr, Calibre-Web, Audiobookshelf, book discovery, request groups, comics, podcasts). */
export function createDefaultDetailRegistry(deps: DefaultDetailDeps = NOOP_DEPS): DetailRegistry {
  const registry = createDetailRegistry();
  registry.register(createSeerrProvider(deps));
  registry.register(createTrackseerrProvider(deps));
  registry.register(createCalibreProvider(deps));
  registry.register(createAudiobookshelfProvider(deps));
  registry.register(createBookDiscoveryProvider(deps));
  registry.register(createRequestsProvider(deps));
  registry.register(createComicsProvider());
  registry.register(createPodcastsProvider());
  return registry;
}
