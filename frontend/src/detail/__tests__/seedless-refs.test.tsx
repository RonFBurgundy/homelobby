import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookItem,
  ComicSeriesDetailResponse,
  MusicLibraryAlbumDetailResponse,
  MusicLibraryArtistDetailResponse,
  PodcastDetailResponse,
  RecentRequestItem,
} from '@homelobby/shared';

type EffectFn = () => void | (() => void);
type StateUpdater<T> = T | ((prev: T) => T);

const harness = vi.hoisted(() => {
  interface EffectSlot {
    deps?: ReadonlyArray<unknown>;
    cleanup?: void | (() => void);
  }
  return {
    active: false,
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>,
    effects: [] as EffectSlot[],
    pending: [] as Array<() => void>,
    stateIdx: 0,
    refIdx: 0,
    effIdx: 0,
    setStateCalls: 0,
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (next: StateUpdater<T>) => void] => {
      if (!harness.active) {
        return actual.useState(initial);
      }
      const i = harness.stateIdx;
      harness.stateIdx += 1;
      if (!(i in harness.states)) {
        harness.states[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (next: StateUpdater<T>): void => {
        harness.setStateCalls += 1;
        const prev = harness.states[i] as T;
        harness.states[i] =
          typeof next === 'function' ? (next as (value: T) => T)(prev) : next;
      };
      return [harness.states[i] as T, setter];
    },
    useRef: <T,>(initial: T): { current: T } => {
      if (!harness.active) {
        return actual.useRef(initial);
      }
      const i = harness.refIdx;
      harness.refIdx += 1;
      harness.refs[i] ??= { current: initial };
      return harness.refs[i] as { current: T };
    },
    useEffect: (fn: EffectFn, deps?: ReadonlyArray<unknown>): void => {
      if (!harness.active) {
        actual.useEffect(fn, deps);
        return;
      }
      const i = harness.effIdx;
      harness.effIdx += 1;
      const slot = (harness.effects[i] ??= {});
      const changed = !slot.deps || !deps || slot.deps.some((dep, k) => !Object.is(dep, deps[k]));
      if (!changed) return;
      harness.pending.push(() => {
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.deps = deps;
        slot.cleanup = fn();
      });
    },
  };
});

import { ToastProvider } from '../../components/ui';
import {
  DetailHost,
  audiobookIdRef,
  bookIdRef,
  comicIdRef,
  createDefaultDetailRegistry,
  musicLibraryAlbumIdRef,
  musicLibraryArtistIdRef,
  podcastIdRef,
  requestItemIdRef,
  type DetailHostState,
  type DetailRef,
} from '../index';

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

class MountedDetail {
  private readonly states: unknown[] = [];
  private readonly refs: Array<{ current: unknown }> = [];
  private readonly effects: Array<{
    deps?: ReadonlyArray<unknown>;
    cleanup?: void | (() => void);
  }> = [];
  private readonly registry = createDefaultDetailRegistry();
  private readonly hostState: DetailHostState;
  readonly onClose = vi.fn();

  constructor(ref: DetailRef) {
    const entry = { ref, extras: {} };
    this.hostState = {
      current: entry,
      stack: [entry],
      openDetail: vi.fn(),
      closeDetail: this.onClose,
      closeAll: vi.fn(),
      replaceDetail: vi.fn(),
    };
  }

  renderElement(): ReactElement {
    const fragment = DetailHost({
      registry: this.registry,
      state: this.hostState,
      csrfToken: 'csrf-1',
      isAdmin: false,
      onNavigate: vi.fn(),
    });
    if (fragment === null) {
      throw new Error('DetailHost resolved to null');
    }
    const providers = fragment.props.children as ReactElement<{ children: ReactElement<Record<string, unknown>> }>[];
    const loaderEl = providers[0]!.props.children;
    const LoaderComponent = loaderEl.type as (props: Record<string, unknown>) => ReactElement;

    harness.states = this.states;
    harness.refs = this.refs;
    harness.effects = this.effects;
    harness.stateIdx = 0;
    harness.refIdx = 0;
    harness.effIdx = 0;
    harness.pending = [];
    harness.active = true;
    try {
      const rendered = LoaderComponent(loaderEl.props);
      for (const run of harness.pending) run();
      return rendered;
    } finally {
      harness.active = false;
    }
  }

  renderHtml(): string {
    const element = this.renderElement();
    return renderToStaticMarkup(<ToastProvider>{element}</ToastProvider>);
  }

  unmount(): void {
    for (const slot of this.effects) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = undefined;
      slot.deps = undefined;
    }
  }
}

const BOOK_42: BookItem = {
  id: 42,
  title: 'Dune',
  authors: ['Frank Herbert'],
  summary: 'Desert planet.',
  published: '1965-08-01',
  categories: ['Sci-Fi'],
  hasCover: true,
  formats: [],
};

const AUDIOBOOK_7: AudiobookItem = {
  id: 'ab-7',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  publishedYear: '2021',
  description: 'A lone astronaut.',
  genres: ['Sci-Fi'],
  durationSeconds: 58000,
  numChapters: 30,
  addedAt: null,
  coverUrl: '/api/audiobooks/ab-7/cover',
  downloadUrl: '/api/audiobooks/ab-7/download',
};

const COMIC_DETAIL: ComicSeriesDetailResponse = {
  series: {
    sourceId: 'komga',
    id: 'abc',
    libraryId: 'lib-1',
    title: 'Saga',
    summary: 'Space opera.',
    publisher: 'Image',
    status: 'ONGOING',
    genres: ['Sci-Fi'],
    authors: ['Brian K. Vaughan'],
    bookCount: 12,
    coverUrl: null,
  },
  books: [],
  totalBooks: 12,
  hasMore: true,
};

const PODCAST_DETAIL: PodcastDetailResponse = {
  podcast: {
    sourceId: 'abs',
    id: 'pod-9',
    title: 'Darknet Diaries',
    author: 'Jack Rhysider',
    description: 'True stories.',
    episodeCount: 150,
    coverUrl: null,
  },
  episodes: [],
  totalEpisodes: 150,
  hasMore: true,
};

const REQUEST_ITEM: RecentRequestItem = {
  id: 'music:77',
  sourceId: 'trackseerr',
  domain: 'music',
  mediaType: 'album',
  externalId: 'mb-1',
  title: 'Discovery',
  subtitle: 'Daft Punk',
  imageUrl: null,
  status: 'pending',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00Z',
  group: null,
  book: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('seedless detail refs through DetailHost', () => {
  it('shows loading state for bookIdRef then renders the book modal title', async () => {
    let resolveFetch: ((res: Response) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(bookIdRef('42'));
    const loadingHtml = mounted.renderHtml();
    expect(loadingHtml).toContain('role="dialog"');
    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain('Loading book');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/library/items/calibre-web/42',
      expect.objectContaining({ method: 'GET' }),
    );

    resolveFetch?.(jsonResponse({ format: 'ebook', sourceId: 'calibre-web', item: BOOK_42 }));
    await flush();

    const loadedHtml = mounted.renderHtml();
    expect(loadedHtml).toContain('Dune');
    expect(loadedHtml).toContain('Frank Herbert');
    mounted.unmount();
  });

  it('shows not-found message on 404 from fetchLibraryItem', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'Not found' }, 404));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(bookIdRef('999'));
    mounted.renderHtml();
    await flush();

    const html = mounted.renderHtml();
    expect(html).toContain('This title is no longer in the library.');
    expect(html).toContain('Close');
    mounted.unmount();
  });

  it('shows error alert and logs a warning on 500 from fetchLibraryItem', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'Server error' }, 500));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(bookIdRef('42'));
    mounted.renderHtml();
    await flush();

    const html = mounted.renderHtml();
    expect(html).toContain('role="alert"');
    expect(html).toContain('Couldn&#x27;t load this title right now.');
    expect(warnSpy).toHaveBeenCalledWith('[detail] Failed to load book:', expect.anything());
    mounted.unmount();
  });

  it('treats a mismatched library format from calibre-web as not found', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ format: 'audiobook', sourceId: 'calibre-web', item: AUDIOBOOK_7 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(bookIdRef('42'));
    mounted.renderHtml();
    await flush();

    expect(mounted.renderHtml()).toContain('This title is no longer in the library.');
    mounted.unmount();
  });

  it('loads audiobookIdRef from audiobookshelf and renders the audiobook modal', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ format: 'audiobook', sourceId: 'audiobookshelf', item: AUDIOBOOK_7 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(audiobookIdRef('ab-7'));
    mounted.renderHtml();
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/library/items/audiobookshelf/ab-7',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mounted.renderHtml()).toContain('Project Hail Mary');
    mounted.unmount();
  });

  it('loads comicIdRef via /api/comics/3/abc?limit=1 and renders the comic window', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(COMIC_DETAIL));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(comicIdRef('3', 'abc'));
    mounted.renderHtml();
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/comics/3/abc?limit=1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mounted.renderHtml()).toContain('Saga');
    mounted.unmount();
  });

  it('loads podcastIdRef via /api/podcasts/abs/pod-9?limit=1 and renders the podcast window', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(PODCAST_DETAIL));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(podcastIdRef('abs', 'pod-9'));
    mounted.renderHtml();
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/podcasts/abs/pod-9?limit=1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mounted.renderHtml()).toContain('Darknet Diaries');
    mounted.unmount();
  });

  it('loads musicLibraryAlbumIdRef via /api/music-library/<s>/albums/<id> and renders the album window', async () => {
    const albumDetail: MusicLibraryAlbumDetailResponse = {
      album: {
        sourceId: 'navidrome',
        id: 'al1',
        title: 'Discovery',
        artist: 'Daft Punk',
        artistId: 'ar1',
        year: 2001,
        genres: ['Electronic'],
        trackCount: 14,
        durationSeconds: 3660,
        musicBrainzId: null,
        coverUrl: '/api/music-library/navidrome/cover/al1',
      },
      tracks: [],
    };
    const fetchMock = vi.fn(async () => jsonResponse(albumDetail));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(musicLibraryAlbumIdRef('navidrome', 'al1'));
    mounted.renderHtml();
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/music-library/navidrome/albums/al1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mounted.renderHtml()).toContain('Discovery');
    mounted.unmount();
  });

  it('shows not-found message when musicLibraryAlbumIdRef returns 404', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'Not found' }, 404));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(musicLibraryAlbumIdRef('navidrome', 'missing'));
    mounted.renderHtml();
    await flush();

    expect(mounted.renderHtml()).toContain('This title is no longer in the library.');
    mounted.unmount();
  });

  it('loads musicLibraryArtistIdRef via /api/music-library/<s>/artists/<id> and renders the artist window', async () => {
    const artistDetail: MusicLibraryArtistDetailResponse = {
      artist: {
        sourceId: 'navidrome',
        id: 'ar1',
        name: 'Daft Punk',
        albumCount: 4,
        musicBrainzId: null,
        coverUrl: '/api/music-library/navidrome/cover/ar1',
      },
      albums: [],
    };
    const fetchMock = vi.fn(async () => jsonResponse(artistDetail));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(musicLibraryArtistIdRef('navidrome', 'ar1'));
    mounted.renderHtml();
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/music-library/navidrome/artists/ar1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mounted.renderHtml()).toContain('Daft Punk');
    mounted.unmount();
  });

  it('loads requestItemIdRef via /api/requests/item/<source>/<id> and renders the request window', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(REQUEST_ITEM));
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(requestItemIdRef('trackseerr', 'music:77'));
    expect(mounted.renderHtml()).toContain('aria-busy="true"');
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/requests/item/trackseerr/music%3A77',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mounted.renderHtml()).toContain('Discovery');
    mounted.unmount();
  });

  it('shows the not-found state when the request is gone or hidden (404)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'Not found' }, 404)));
    const mounted = new MountedDetail(requestItemIdRef('trackseerr', 'music:404'));
    mounted.renderHtml();
    await flush();
    expect(mounted.renderHtml()).toContain('no longer');
    mounted.unmount();
  });

  it('opens a request from any registered source by its ids alone', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ...REQUEST_ITEM, id: 'x:1', sourceId: 'fakesrc', title: 'Fake Source Request' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const mounted = new MountedDetail(requestItemIdRef('fakesrc', 'x:1'));
    mounted.renderHtml();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/requests/item/fakesrc/x%3A1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mounted.renderHtml()).toContain('Fake Source Request');
    mounted.unmount();
  });

  it('does not update state after unmount when fetch resolves late', async () => {
    let resolveFetch: ((res: Response) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const mounted = new MountedDetail(bookIdRef('42'));
    mounted.renderHtml();
    const callsBeforeUnmount = harness.setStateCalls;

    mounted.unmount();
    resolveFetch?.(jsonResponse({ format: 'ebook', sourceId: 'calibre-web', item: BOOK_42 }));
    await flush();

    expect(harness.setStateCalls).toBe(callsBeforeUnmount);
  });
});
