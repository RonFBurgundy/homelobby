import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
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
  CreateMusicRequestResponse,
  MusicDetailResponse,
  MusicDiscoveryItem,
  MusicLibraryAlbum,
  MusicLibraryArtist,
  MusicLibraryTrack,
  PodcastEpisode,
  PodcastSummary,
  RecentRequestItem,
  SeerrMediaDetail,
} from '@homelobby/shared';
import { AudiobookDetailModal, BookDetailModal, BookRequestModal } from '../components/media';
import { Modal } from '../components/ui';
import { ComicSeriesDetailModal } from '../components/views/comics/ComicParts';
import {
  MusicLibraryAlbumModal,
  MusicLibraryArtistModal,
} from '../components/views/musicLibrary/MusicLibraryParts';
import { PodcastDetailModal } from '../components/views/podcasts/PodcastParts';
import { MusicDetailModal } from '../components/views/requests/MusicDetailModal';
import { RequestDetailModal } from '../components/views/requests/RequestDetailModal';
import { SeerrMediaDetailModal } from '../components/views/requests/SeerrMediaDetailModal';
import { ApiError, postMusicRequest } from '../services/api';
import { fetchComicSeries } from '../services/comicsApi';
import { fetchLibraryItem } from '../services/libraryItemsApi';
import {
  fetchMusicLibraryAlbum,
  fetchMusicLibraryArtist,
} from '../services/musicLibraryApi';
import { fetchRequestItem } from '../services/accountApi';
import { fetchPodcastDetail } from '../services/podcastsApi';
import { fetchSeerrMediaDetail, submitSeerrMediaRequest } from '../services/seerrApi';
import { fetchMusicDetail } from '../services/trackseerrApi';
import { requestsFocusForRecentRequest, setRequestsFocus } from '../navigation/requestsFocus';
import {
  REQUEST_DETAIL_PROVIDER,
  musicLibraryAlbumRef,
  musicLibraryArtistRef,
  musicRef,
  personRef,
  requestItemFromSeed,
  seerrRef,
} from './refs';
import { createPeopleProvider } from './peopleProvider';
import { requestDiscoveryMusicItem } from './requestMusicItem';
import { findRequestSource, type RequestDetailSource } from './requestSources';
import { trackseerrPlaylistSource } from './trackseerrPlaylistSource';
import { createDetailRegistry, type DetailRegistry } from './registry';
import type { DetailContext, DetailProvider, DetailRef } from './types';

/** Host-view capabilities the built-in providers need; all optional-safe no-ops by default. */
export interface DefaultDetailDeps {
  /** Called after a request was submitted so the hosting view can reload its feeds. */
  readonly onChanged: () => void;
  /** Called after a request was cancelled from a title window. Defaults to `onChanged`. */
  readonly onCancelled?: () => void;
  /** Views that patch their own rows override this; the default sends the request and reports it. */
  /** Returning the server's answer lets the window offer cancel. */
  readonly requestMusicItem?: (
    item: MusicDiscoveryItem,
  ) => Promise<void | CreateMusicRequestResponse>;
  /**
   * Submits a music request for a view that tracks its own busy state. Resolves to the server's
   * answer (which lets the window offer cancel), or false on failure. Defaults to a plain POST.
   */
  readonly requestCustomMusic?: (
    input: CreateMusicRequest,
    key: string,
  ) => Promise<CreateMusicRequestResponse | boolean>;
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

function useLoaded<T>(
  load: () => Promise<T>,
  fallback: string,
  key: string,
): FetchState<T> & { readonly reload: () => void } {
  const [state, setState] = useState<FetchState<T>>({ data: null, loading: true, error: null });
  const loadRef = useRef(load);
  loadRef.current = load;
  const reloadSeqRef = useRef(0);
  useEffect(() => {
    let cancelled = false;
    // A reload still in flight for the previous target must not overwrite this one.
    reloadSeqRef.current += 1;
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

  // Refetches the same target without blanking what is on screen.
  const reload = useCallback((): void => {
    const seq = ++reloadSeqRef.current;
    void loadRef.current().then(
      (data) => {
        if (reloadSeqRef.current === seq) setState({ data, loading: false, error: null });
      },
      (err: unknown) => {
        if (reloadSeqRef.current === seq) {
          setState((prev) => ({ ...prev, error: err instanceof Error ? err.message : fallback }));
        }
      },
    );
  }, [fallback]);
  return { ...state, reload };
}

type SeedLoaderState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'loaded'; readonly seed: T }
  | { readonly status: 'not_found' }
  | { readonly status: 'error' };

interface SeedLoaderProps<T> {
  readonly load: () => Promise<T | null>;
  readonly render: (seed: T) => JSX.Element;
  readonly ctx: DetailContext;
  readonly label: string;
}

function SeedLoader<T>({ load, render, ctx, label }: SeedLoaderProps<T>): JSX.Element {
  const [state, setState] = useState<SeedLoaderState<T>>({ status: 'loading' });
  const loadRef = useRef(load);
  loadRef.current = load;
  const labelRef = useRef(label);
  labelRef.current = label;

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void loadRef
      .current()
      .then((seed) => {
        if (cancelled) return;
        if (seed === null) {
          setState({ status: 'not_found' });
        } else {
          setState({ status: 'loaded', seed });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn(`[detail] Failed to load ${labelRef.current}:`, err);
        setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === 'loaded') {
    return render(state.seed);
  }

  const closeFooter = (
    <button
      type="button"
      onClick={ctx.onClose}
      className="tape-deck-btn px-3 py-1.5 text-xs"
    >
      Close
    </button>
  );

  if (state.status === 'loading') {
    return (
      <Modal
        open
        onClose={ctx.onClose}
        size="lg"
        title={`Loading ${label}…`}
        closeLabel={`Close ${label} details`}
      >
        <div
          aria-busy="true"
          className="flex items-center justify-center gap-2 py-16 text-xs text-ink-secondary"
        >
          <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
          <span>Loading details…</span>
        </div>
      </Modal>
    );
  }

  if (state.status === 'not_found') {
    return (
      <Modal
        open
        onClose={ctx.onClose}
        size="md"
        title="Title unavailable"
        closeLabel={`Close ${label} details`}
        footer={closeFooter}
      >
        <p className="text-xs text-ink-secondary">This title is no longer in the library.</p>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={ctx.onClose}
      size="md"
      title="Unable to load title"
      closeLabel={`Close ${label} details`}
      footer={closeFooter}
    >
      <div
        role="alert"
        className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-xs text-status-error"
      >
        Couldn&apos;t load this title right now.
      </div>
    </Modal>
  );
}

function splitSourceAndId(composite: string): readonly [string, string] | null {
  const colon = composite.indexOf(':');
  if (colon <= 0 || colon === composite.length - 1) return null;
  const sourceId = composite.slice(0, colon);
  const itemId = composite.slice(colon + 1);
  return sourceId !== '' && itemId !== '' ? [sourceId, itemId] : null;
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

export function isMusicLibraryAlbumSeed(value: unknown): value is MusicLibraryAlbum {
  return (
    isObject(value) &&
    typeof value['sourceId'] === 'string' &&
    typeof value['id'] === 'string' &&
    typeof value['title'] === 'string' &&
    Array.isArray(value['genres']) &&
    typeof value['trackCount'] === 'number'
  );
}

export function isMusicLibraryArtistSeed(value: unknown): value is MusicLibraryArtist {
  return (
    isObject(value) &&
    typeof value['sourceId'] === 'string' &&
    typeof value['id'] === 'string' &&
    typeof value['name'] === 'string' &&
    typeof value['albumCount'] === 'number'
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
      csrfToken={csrfToken}
      {...(ctx.existingRequest ? { existingRequest: ctx.existingRequest } : {})}
      onClose={ctx.onClose}
      onSubmitRequest={submit}
      onRequestCancelled={() => {
        state.reload();
        (deps.onCancelled ?? deps.onChanged)();
      }}
      onSelectRecommendation={(item) => ctx.openDetail(seerrRef(item.mediaType, item.id))}
      onOpenPerson={(personId) => ctx.openDetail(personRef('seerr', String(personId)))}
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
      {...(target.focusId !== undefined ? { focusTrackId: target.focusId } : {})}
      requestingId={deps.musicRequestingId}
      csrfToken={ctx.csrfToken}
      {...(ctx.existingRequest ? { existingRequest: ctx.existingRequest } : {})}
      onClose={ctx.onClose}
      onOpenAlbum={(albumId) => ctx.openDetail(musicRef('album', albumId))}
      onOpenArtist={(artistId) => ctx.openDetail(musicRef('artist', artistId))}
      onRequestDiscoveryItem={
        deps.requestMusicItem ??
        (async (item) => {
          const res = await requestDiscoveryMusicItem(item, ctx.csrfToken);
          deps.onChanged();
          return res;
        })
      }
      onRequestCustom={
        deps.requestCustomMusic ??
        (async (input) => {
          if (!ctx.csrfToken) return false;
          const res = await postMusicRequest(input, ctx.csrfToken);
          deps.onChanged();
          return res;
        })
      }
      onRequestCancelled={() => {
        state.reload();
        (deps.onCancelled ?? deps.onChanged)();
      }}
      onViewRequest={ctx.onViewRequest}
    />
  );
}

function createSeerrProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'seerr',
    canOpen: (ref) =>
      (ref.provider === 'seerr' || ref.provider === 'ombi') &&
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

function renderBookDetail(
  book: BookItem,
  ctx: DetailContext,
  deps: DefaultDetailDeps,
): JSX.Element {
  return (
    <EnsureFormatLookup title={book.title} ensure={deps.ensureFormatLookup}>
      <BookDetailModal
        book={book}
        onClose={ctx.onClose}
        onOpenDetail={ctx.openDetail}
        csrfToken={ctx.csrfToken}
        hasAudiobook={deps.hasAudiobookTitle(book.title)}
        audiobookLookupPending={deps.isAudiobookLookupPending(book.title)}
        onAudiobookRequested={deps.onChanged}
        onRequestCancelled={deps.onCancelled ?? deps.onChanged}
      />
    </EnsureFormatLookup>
  );
}

function createCalibreProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'calibre-web',
    canOpen: (ref) =>
      ref.provider === 'calibre-web' &&
      ref.kind === 'book' &&
      (isBookItemSeed(ref.seed) || (ref.seed === undefined && ref.id !== '')),
    render: (ref, ctx) => {
      if (isBookItemSeed(ref.seed)) {
        return renderBookDetail(ref.seed, ctx, deps);
      }
      if (ref.seed === undefined && ref.id !== '') {
        return (
          <SeedLoader<BookItem>
            label="book"
            ctx={ctx}
            load={async () => {
              const entry = await fetchLibraryItem('calibre-web', ref.id);
              return entry?.format === 'ebook' ? entry.item : null;
            }}
            render={(book) => renderBookDetail(book, ctx, deps)}
          />
        );
      }
      return null;
    },
  };
}

function renderAudiobookDetail(
  item: AudiobookItem,
  ctx: DetailContext,
  deps: DefaultDetailDeps,
): JSX.Element {
  return (
    <EnsureFormatLookup title={item.title} ensure={deps.ensureFormatLookup}>
      <AudiobookDetailModal
        item={item}
        onClose={ctx.onClose}
        onOpenDetail={ctx.openDetail}
        csrfToken={ctx.csrfToken}
        hasEbook={deps.hasEbookTitle(item.title)}
        ebookLookupPending={deps.isEbookLookupPending(item.title)}
        onEbookRequested={deps.onChanged}
        onRequestCancelled={deps.onCancelled ?? deps.onChanged}
      />
    </EnsureFormatLookup>
  );
}

function createAudiobookshelfProvider(deps: DefaultDetailDeps): DetailProvider {
  return {
    id: 'audiobookshelf',
    canOpen: (ref) =>
      ref.provider === 'audiobookshelf' &&
      ref.kind === 'audiobook' &&
      (isAudiobookSeed(ref.seed) || (ref.seed === undefined && ref.id !== '')),
    render: (ref, ctx) => {
      if (isAudiobookSeed(ref.seed)) {
        return renderAudiobookDetail(ref.seed, ctx, deps);
      }
      if (ref.seed === undefined && ref.id !== '') {
        return (
          <SeedLoader<AudiobookItem>
            label="audiobook"
            ctx={ctx}
            load={async () => {
              const entry = await fetchLibraryItem('audiobookshelf', ref.id);
              return entry?.format === 'audiobook' ? entry.item : null;
            }}
            render={(item) => renderAudiobookDetail(item, ctx, deps)}
          />
        );
      }
      return null;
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
            onOpenDetail={ctx.openDetail}
            canRequest={deps.bookDiscoverCanRequest}
            hasEbook={deps.hasEbookTitle(book.title)}
            hasAudiobook={deps.hasAudiobookTitle(book.title)}
            ebookLookupPending={deps.isEbookLookupPending(book.title)}
            audiobookLookupPending={deps.isAudiobookLookupPending(book.title)}
            onClose={ctx.onClose}
            onRequested={deps.onChanged}
            onRequestCancelled={deps.onCancelled ?? deps.onChanged}
            existingRequest={
              existing !== undefined && existing.book !== null
                ? {
                    kind: existing.book.kind,
                    status: existing.status,
                    requestedBy: existing.requestedBy,
                    ...(existing.requestedByViewer !== undefined
                      ? { requestedByViewer: existing.requestedByViewer }
                      : {}),
                    requestId: existing.id,
                    sourceId: existing.sourceId,
                    canCancel: existing.canCancel,
                    cancelRemovesRecordOnly: existing.cancelRemovesRecordOnly,
                    ...(ctx.onViewRequest ? { onViewRequest: ctx.onViewRequest } : {}),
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
      (((ref.kind === 'group' || ref.kind === 'track') && requestItemFromSeed(ref.seed) !== null) ||
        (ref.kind === 'item' &&
          ref.seed === undefined &&
          splitSourceAndId(ref.id) !== null)),
    render: (ref, ctx) => {
      const renderItem = (item: RecentRequestItem): JSX.Element => {
        const onViewRequest =
          ctx.onViewRequest ??
          (ctx.existingRequest === undefined
            ? () => {
                setRequestsFocus(
                  requestsFocusForRecentRequest(item, ctx.isAdmin ? 'all' : undefined),
                );
                ctx.onClose();
                ctx.onNavigate('requests');
              }
            : undefined);
        return (
          <RequestDetailModal
            item={item}
            source={findRequestSource(sources, item)}
            csrfToken={ctx.csrfToken}
            onClose={ctx.onClose}
            onChanged={deps.onChanged}
            {...(onViewRequest ? { onViewRequest } : {})}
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
      };
      if (ref.kind === 'item') {
        const parts = splitSourceAndId(ref.id);
        if (ref.seed !== undefined || parts === null) return null;
        return (
          <SeedLoader<RecentRequestItem>
            label="request"
            ctx={ctx}
            load={() => fetchRequestItem(parts[0], parts[1])}
            render={renderItem}
          />
        );
      }
      const item = requestItemFromSeed(ref.seed);
      return item === null ? null : renderItem(item);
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
      csrfToken={ctx.csrfToken}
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
      csrfToken={ctx.csrfToken}
    />
  );
}

function renderComicDetail(series: ComicSeries, ctx: DetailContext): JSX.Element {
  return <ComicDetail seed={series} ctx={ctx} />;
}

function createComicsProvider(): DetailProvider {
  return {
    id: 'comics',
    canOpen: (ref) =>
      ref.provider === 'comics' &&
      ref.kind === 'series' &&
      (isComicSeriesSeed(ref.seed) || (ref.seed === undefined && ref.id !== '')),
    render: (ref, ctx) => {
      if (isComicSeriesSeed(ref.seed)) {
        return renderComicDetail(ref.seed, ctx);
      }
      if (ref.seed === undefined && ref.id !== '') {
        return (
          <SeedLoader<ComicSeries>
            label="comic"
            ctx={ctx}
            load={async () => {
              const parts = splitSourceAndId(ref.id);
              if (parts === null) return null;
              try {
                const detail = await fetchComicSeries(parts[0], parts[1], { limit: 1 });
                return detail.series;
              } catch (err: unknown) {
                if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
                  return null;
                }
                throw err;
              }
            }}
            render={(series) => renderComicDetail(series, ctx)}
          />
        );
      }
      return null;
    },
  };
}

function MusicLibraryAlbumDetail({
  seed,
  ctx,
  focusTrackId,
}: {
  readonly seed: MusicLibraryAlbum;
  readonly ctx: DetailContext;
  readonly focusTrackId?: string | undefined;
}): JSX.Element {
  const [album, setAlbum] = useState<MusicLibraryAlbum>(seed);
  const [tracks, setTracks] = useState<MusicLibraryTrack[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setAlbum(seed);
    setTracks([]);
    setLoading(true);
    setError(null);
    void fetchMusicLibraryAlbum(seed.sourceId, seed.id)
      .then((detail) => {
        if (!cancelled) {
          setAlbum(detail.album);
          setTracks(detail.tracks);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load tracks.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [seed]);

  return (
    <MusicLibraryAlbumModal
      album={album}
      tracks={tracks}
      loading={loading}
      error={error}
      csrfToken={ctx.csrfToken}
      {...(focusTrackId !== undefined ? { focusTrackId } : {})}
      onOpenArtist={(artist) => ctx.openDetail(musicLibraryArtistRef(artist))}
      onClose={ctx.onClose}
    />
  );
}

function MusicLibraryArtistDetail({
  seed,
  ctx,
}: {
  readonly seed: MusicLibraryArtist;
  readonly ctx: DetailContext;
}): JSX.Element {
  const [artist, setArtist] = useState<MusicLibraryArtist>(seed);
  const [albums, setAlbums] = useState<MusicLibraryAlbum[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setArtist(seed);
    setAlbums([]);
    setLoading(true);
    setError(null);
    void fetchMusicLibraryArtist(seed.sourceId, seed.id)
      .then((detail) => {
        if (!cancelled) {
          setArtist(detail.artist);
          setAlbums(detail.albums);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load albums.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [seed]);

  return (
    <MusicLibraryArtistModal
      artist={artist}
      albums={albums}
      loading={loading}
      error={error}
      csrfToken={ctx.csrfToken}
      onOpenAlbum={(nextAlbum) => ctx.openDetail(musicLibraryAlbumRef(nextAlbum))}
      onClose={ctx.onClose}
    />
  );
}

function renderMusicLibraryAlbumDetail(
  album: MusicLibraryAlbum,
  ctx: DetailContext,
  focusTrackId?: string,
): JSX.Element {
  return <MusicLibraryAlbumDetail seed={album} ctx={ctx} focusTrackId={focusTrackId} />;
}

function renderMusicLibraryArtistDetail(artist: MusicLibraryArtist, ctx: DetailContext): JSX.Element {
  return <MusicLibraryArtistDetail seed={artist} ctx={ctx} />;
}

function createMusicLibraryProvider(): DetailProvider {
  return {
    id: 'music-library',
    canOpen: (ref) =>
      ref.provider === 'music-library' &&
      ((ref.kind === 'album' &&
        (isMusicLibraryAlbumSeed(ref.seed) || (ref.seed === undefined && ref.id !== ''))) ||
        (ref.kind === 'artist' &&
          (isMusicLibraryArtistSeed(ref.seed) || (ref.seed === undefined && ref.id !== '')))),
    render: (ref, ctx) => {
      if (ref.kind === 'album') {
        if (isMusicLibraryAlbumSeed(ref.seed)) {
          return renderMusicLibraryAlbumDetail(ref.seed, ctx, ref.focusId);
        }
        if (ref.seed === undefined && ref.id !== '') {
          return (
            <SeedLoader<MusicLibraryAlbum>
              label="album"
              ctx={ctx}
              load={async () => {
                const parts = splitSourceAndId(ref.id);
                if (parts === null) return null;
                try {
                  const detail = await fetchMusicLibraryAlbum(parts[0], parts[1]);
                  return detail.album;
                } catch (err: unknown) {
                  if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
                    return null;
                  }
                  throw err;
                }
              }}
              render={(album) => renderMusicLibraryAlbumDetail(album, ctx, ref.focusId)}
            />
          );
        }
      }
      if (ref.kind === 'artist') {
        if (isMusicLibraryArtistSeed(ref.seed)) {
          return renderMusicLibraryArtistDetail(ref.seed, ctx);
        }
        if (ref.seed === undefined && ref.id !== '') {
          return (
            <SeedLoader<MusicLibraryArtist>
              label="artist"
              ctx={ctx}
              load={async () => {
                const parts = splitSourceAndId(ref.id);
                if (parts === null) return null;
                try {
                  const detail = await fetchMusicLibraryArtist(parts[0], parts[1]);
                  return detail.artist;
                } catch (err: unknown) {
                  if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
                    return null;
                  }
                  throw err;
                }
              }}
              render={(artist) => renderMusicLibraryArtistDetail(artist, ctx)}
            />
          );
        }
      }
      return null;
    },
  };
}

function renderPodcastDetail(podcast: PodcastSummary, ctx: DetailContext): JSX.Element {
  return <PodcastDetail seed={podcast} ctx={ctx} />;
}

function createPodcastsProvider(): DetailProvider {
  return {
    id: 'podcasts',
    canOpen: (ref) =>
      ref.provider === 'podcasts' &&
      ref.kind === 'podcast' &&
      (isPodcastSummarySeed(ref.seed) || (ref.seed === undefined && ref.id !== '')),
    render: (ref, ctx) => {
      if (isPodcastSummarySeed(ref.seed)) {
        return renderPodcastDetail(ref.seed, ctx);
      }
      if (ref.seed === undefined && ref.id !== '') {
        return (
          <SeedLoader<PodcastSummary>
            label="podcast"
            ctx={ctx}
            load={async () => {
              const parts = splitSourceAndId(ref.id);
              if (parts === null) return null;
              try {
                const detail = await fetchPodcastDetail(parts[0], parts[1], { limit: 1 });
                return detail.podcast;
              } catch (err: unknown) {
                if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
                  return null;
                }
                throw err;
              }
            }}
            render={(podcast) => renderPodcastDetail(podcast, ctx)}
          />
        );
      }
      return null;
    },
  };
}

/** Registry with the built-in providers (Seerr/Ombi, TrackSeerr, Music Library, Calibre-Web, Audiobookshelf, book discovery, request groups, comics, podcasts). */
export function createDefaultDetailRegistry(
  deps: Partial<DefaultDetailDeps> = {},
): DetailRegistry {
  const resolved: DefaultDetailDeps = { ...NOOP_DEPS, ...deps };
  const registry = createDetailRegistry();
  registry.register(createSeerrProvider(resolved));
  registry.register(createTrackseerrProvider(resolved));
  registry.register(createMusicLibraryProvider());
  registry.register(createCalibreProvider(resolved));
  registry.register(createAudiobookshelfProvider(resolved));
  registry.register(createBookDiscoveryProvider(resolved));
  registry.register(createRequestsProvider(resolved));
  registry.register(createComicsProvider());
  registry.register(createPodcastsProvider());
  registry.register(createPeopleProvider());
  return registry;
}
