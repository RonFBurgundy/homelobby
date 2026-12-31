// @vitest-environment happy-dom
// Every new requestable kind must add a row here.
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  BookRequestKind,
  BookRequestRecord,
  IssueProviderInfo,
  MediaBackendInfo,
  MediaRequestOptions,
  QuotaGroup,
  SeerrMediaDetail,
} from '@homelobby/shared';
import { TitleActionsProvider, TitleActionsRoot, useOpenTitleDetail } from '../../../actions';
import { musicRef } from '../../../detail';
import { FeaturesProvider } from '../../../features';
import { postMusicRequest, submitSeerrMediaRequest } from '../../../services';
import { renderWithProviders } from '../../../test/dom';
import { AudiobookDetailModal, BookDetailModal, BookRequestModal } from '../../media';
import { MusicDetailModal, type MusicDetailData } from '../../views/requests/MusicDetailModal';
import { SeerrMediaDetailModal } from '../../views/requests/SeerrMediaDetailModal';

const ALL_FEATURES = new Set([
  'movies_tv',
  'music',
  'music_library',
  'books',
  'audiobooks',
  'ereader_delivery',
  'issues',
]);

const SEERR_BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
  viewer: { request4kMovie: true, request4kTv: true },
};

const SEERR_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'seerr',
  label: 'Movies & TV',
  domain: 'media',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  issueTypes: [{ id: 'video', label: 'Video' }],
  detailFields: [],
  maxMessageLength: 500,
};

const BOOKS_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'books',
  label: 'Books',
  domain: 'books',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  issueTypes: [{ id: 'corrupt_file', label: 'Corrupt file' }],
  detailFields: [],
  maxMessageLength: 300,
};

const TRACKSEERR_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'trackseerr',
  label: 'Music',
  domain: 'music',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  issueTypes: [{ id: 'wrong_track', label: 'Wrong track' }],
  detailFields: [],
  maxMessageLength: 300,
};

const BASIC_REQUEST_OPTIONS: MediaRequestOptions = {
  servers: [],
  selected: {
    serverId: null,
    profileId: null,
    rootFolder: null,
    languageProfileId: null,
    tags: [],
  },
  profiles: [],
  rootFolders: [],
  languageProfiles: [],
  tags: [],
  isAnime: false,
  canAdvanced: false,
  can4k: false,
  canRequestAsOtherUser: false,
  canBypassQuota: false,
  users: [],
};

const INITIAL_QUOTAS: readonly QuotaGroup[] = [
  {
    integration: 'seerr',
    label: 'Movies & TV',
    source: 'native',
    icon: 'film',
    buckets: [
      {
        kind: 'movie',
        label: 'Movies Quota',
        bucket: { limit: 5, days: 7, used: 1, remaining: 4, restricted: false },
      },
      {
        kind: 'tv',
        label: 'TV Quota',
        bucket: { limit: 5, days: 7, used: 1, remaining: 4, restricted: false },
      },
    ],
  },
  {
    integration: 'books',
    label: 'Books',
    source: 'native',
    icon: 'book',
    buckets: [
      {
        kind: 'ebook',
        label: 'eBooks Quota',
        bucket: { limit: 5, days: 7, used: 1, remaining: 4, restricted: false },
      },
      {
        kind: 'audiobook',
        label: 'Audiobooks Quota',
        bucket: { limit: 5, days: 7, used: 1, remaining: 4, restricted: false },
      },
    ],
  },
  {
    integration: 'trackseerr',
    label: 'Music',
    source: 'native',
    icon: 'music',
    buckets: [
      {
        kind: 'albums',
        label: 'Albums Quota',
        bucket: { limit: 10, days: 7, used: 3, remaining: 7, restricted: false },
      },
      {
        kind: 'tracks',
        label: 'Tracks Quota',
        bucket: { limit: 50, days: 7, used: 10, remaining: 40, restricted: false },
      },
    ],
  },
];

const ACCOUNT_SUMMARY = {
  user: {
    id: 1,
    plexId: null,
    username: 'alice',
    email: null,
    thumb: null,
    role: 'user' as const,
  },
  quotas: INITIAL_QUOTAS,
  integrations: {},
};

const MOVIE_DETAIL: SeerrMediaDetail = {
  id: 603,
  mediaType: 'movie',
  mediaDbId: 42,
  title: 'The Matrix',
  tagline: 'Welcome to the Real World',
  overview: 'A computer hacker learns about the true nature of reality.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '1999-03-31',
  runtime: 136,
  voteAverage: 8.7,
  genres: ['Sci-Fi'],
  status: 'unknown',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
};

const TV_DETAIL: SeerrMediaDetail = {
  id: 95396,
  mediaType: 'tv',
  mediaDbId: 88,
  title: 'Severance',
  tagline: null,
  overview: 'Work-life balance taken literally.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '2022-02-18',
  runtime: null,
  voteAverage: 8.4,
  genres: ['Drama'],
  status: 'partially_available',
  status4k: 'available',
  releaseStatus: 'Returning Series',
  seasons: [
    { seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: '2022-02-18', status: 'available' },
    { seasonNumber: 2, name: 'Season 2', episodeCount: 10, airDate: '2025-01-17', status: 'unknown' },
  ],
};

const DISCOVER_BOOK: BookDiscoverItem = {
  id: 'hc-42',
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  year: 2021,
  coverUrl: null,
  description: 'A lone astronaut wakes up with amnesia on a desperate mission.',
  rating: 4.8,
  isbn: '9780593135204',
  seriesName: 'Hail Mary',
  seriesPosition: 1,
  provider: 'hardcover',
  genres: [],
};

const LIBRARY_BOOK: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const LIBRARY_AUDIOBOOK: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  genres: ['Sci-Fi'],
  publishedYear: '2021',
  description: 'Space rescue.',
  durationSeconds: 3600,
  numChapters: 12,
  coverUrl: '/api/audiobooks/ab-1/cover',
  addedAt: '2026-01-10T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-1/download',
};

const MUSIC_ALBUM_DETAIL: MusicDetailData = {
  kind: 'album',
  id: 'alb-1',
  title: 'Discovery',
  artist: 'Daft Punk',
  artistDiscoveryId: 'art-1',
  coverUrl: null,
  releaseDate: '2001-03-12',
  status: null,
  tracks: [
    {
      id: 'trk-1',
      title: 'One More Time',
      trackNumber: 1,
      durationSeconds: 320,
      status: null,
    },
    {
      id: 'trk-2',
      title: 'Aerodynamic',
      trackNumber: 2,
      durationSeconds: 207,
      status: 'available',
    },
  ],
  albums: [],
};

const MUSIC_ARTIST_DETAIL: MusicDetailData = {
  kind: 'artist',
  id: 'art-1',
  title: 'Daft Punk',
  artist: null,
  coverUrl: null,
  releaseDate: null,
  status: null,
  tracks: [],
  albums: [
    {
      id: 'alb-9',
      itemType: 'album',
      title: 'Homework',
      artist: 'Daft Punk',
      album: 'Homework',
      coverUrl: null,
      releaseDate: '1997-01-20',
      status: null,
      requestStatus: null,
    },
  ],
};

/** Set once the artist window has asked for its profile; the discography follows the answer. */
let artistProfileAsked = false;

/** Opens the artist window through the app-level title host, which supplies no request handler. */
function OpenArtistWindow(): null {
  const open = useOpenTitleDetail();
  useEffect(() => {
    open?.(musicRef('artist', 'art-1'));
  }, [open]);
  return null;
}

function makeBookRequestRecord(kind: BookRequestKind): BookRequestRecord {
  return {
    id: 55,
    userId: 1,
    username: 'alice',
    kind,
    externalId: null,
    title: 'Dune',
    authors: ['Frank Herbert'],
    publishYear: 1965,
    isbn: null,
    coverUrl: null,
    status: 'pending',
    note: '',
    download: null,
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function renderWithTestProviders(ui: ReactElement) {
  return renderWithProviders(
    <FeaturesProvider available={ALL_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        mediaBackend={SEERR_BACKEND}
        initialIssueProviders={[
          SEERR_ISSUE_PROVIDER,
          BOOKS_ISSUE_PROVIDER,
          TRACKSEERR_ISSUE_PROVIDER,
        ]}
        initialQuotas={INITIAL_QUOTAS}
        skipFetch
      >
        {ui}
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

interface RecordedCall {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly csrf: string | null;
}

interface MockFetchController {
  readonly calls: RecordedCall[];
}

function installFetchMock(
  postPath: string,
  postHandler: (
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
  extraGets: Record<string, () => Response> = {},
): MockFetchController {
  const calls: RecordedCall[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const path = new URL(url, 'http://localhost').pathname;

    let parsedBody: unknown = undefined;
    if (typeof init?.body === 'string' && init.body.length > 0) {
      parsedBody = JSON.parse(init.body) as unknown;
    }
    calls.push({ method, path, body: parsedBody, csrf: new Headers(init?.headers).get('x-csrf-token') });

    const extra = method === 'GET' || path === '/api/library/formats' ? extraGets[path] : undefined;
    if (extra !== undefined) return extra();

    // The book window's own lookups: nothing in the library, no open request.
    if (method === 'POST' && path === '/api/library/formats') {
      return new Response(JSON.stringify({ results: {}, itemResults: [], itemMatches: [[]], indexedAt: {} }), {
        status: 200,
      });
    }
    if (method === 'GET' && path === '/api/requests/books/detail') {
      return new Response(JSON.stringify({ viewerRequest: null }), { status: 200 });
    }

    if (method === 'GET' && path === '/api/requests/media/request-options') {
      return new Response(JSON.stringify(BASIC_REQUEST_OPTIONS), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (method === 'GET' && path === '/api/books') {
      return new Response(JSON.stringify({ configured: true, books: [], total: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (method === 'GET' && path === '/api/account/summary') {
      return new Response(JSON.stringify(ACCOUNT_SUMMARY), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (method === 'GET' && path === '/api/requests/music/store-links') {
      return new Response(JSON.stringify({ links: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (method === 'POST' && path === postPath) {
      return postHandler(init);
    }
    throw new Error(`Unexpected fetch: ${method} ${path}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}

interface ContractRow {
  readonly name: string;
  readonly render: () => ReactElement;
  readonly prepare?: (user: UserEvent) => Promise<void>;
  readonly buttonName: string | RegExp;
  readonly inflightButtonName?: string | RegExp;
  readonly requestedButtonName: string | RegExp;
  readonly postPath: string;
  readonly expectedBody: Record<string, unknown>;
  readonly successResponse: unknown;
  /** Extra GET routes the row's window needs. */
  readonly gets?: Record<string, () => Response>;
}

/** The server's library index holds an ebook of the discovered title. */
const OWNED_EBOOK_GETS: Record<string, () => Response> = {
  '/api/library/formats': () =>
    new Response(
      JSON.stringify({
        results: {},
        itemResults: [],
        itemMatches: [[{ format: 'ebook', sourceId: 'calibre-web', externalId: '7' }]],
        indexedAt: {},
      }),
      { status: 200 },
    ),
  '/api/library/items/calibre-web/7': () =>
    new Response(
      JSON.stringify({ format: 'ebook', sourceId: 'calibre-web', item: LIBRARY_BOOK }),
      { status: 200 },
    ),
};

const CONTRACT_ROWS: readonly ContractRow[] = [
  {
    name: 'movie',
    render: () => (
      <SeerrMediaDetailModal
        open
        detail={MOVIE_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={(input) => submitSeerrMediaRequest(input, 'csrf-1')}
      />
    ),
    buttonName: 'Request movie',
    requestedButtonName: 'Requested',
    postPath: '/api/requests/media',
    expectedBody: { mediaType: 'movie', mediaId: 603, is4k: false },
    successResponse: { ok: true, requestId: 202, status: 'pending' },
  },
  {
    name: 'tv (season picker confirm)',
    render: () => (
      <SeerrMediaDetailModal
        open
        detail={TV_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={(input) => submitSeerrMediaRequest(input, 'csrf-1')}
      />
    ),
    prepare: async (user) => {
      await user.click(screen.getByRole('button', { name: 'Request…' }));
      const picker = await screen.findByRole('region', { name: 'Choose seasons' });
      await user.click(within(picker).getByRole('checkbox', { name: /Season 2/ }));
    },
    buttonName: /Request 1 season/,
    inflightButtonName: 'Requesting…',
    requestedButtonName: 'Requested',
    postPath: '/api/requests/media',
    expectedBody: { mediaType: 'tv', mediaId: 95396, seasons: [2], is4k: false },
    successResponse: { ok: true, requestId: 101, status: 'pending' },
  },
  {
    name: 'discover ebook',
    render: () => (
      <BookRequestModal
        book={DISCOVER_BOOK}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />
    ),
    buttonName: 'Request eBook',
    requestedButtonName: 'eBook Requested',
    postPath: '/api/requests/books',
    expectedBody: {
      kind: 'ebook',
      externalId: 'hc-42',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      publishYear: 2021,
      isbn: '9780593135204',
      coverUrl: null,
      provider: 'hardcover',
      seriesName: 'Hail Mary',
      seriesPosition: 1,
      sourceUrl: null,
      note: '',
    },
    successResponse: { request: makeBookRequestRecord('ebook') },
  },
  {
    name: 'discover audiobook',
    render: () => (
      <BookRequestModal
        book={DISCOVER_BOOK}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />
    ),
    buttonName: 'Request audiobook',
    requestedButtonName: 'Audiobook requested',
    postPath: '/api/requests/books',
    expectedBody: {
      kind: 'audiobook',
      externalId: 'hc-42',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      publishYear: 2021,
      isbn: '9780593135204',
      coverUrl: null,
      provider: 'hardcover',
      seriesName: 'Hail Mary',
      seriesPosition: 1,
      sourceUrl: null,
      note: '',
    },
    successResponse: { request: makeBookRequestRecord('audiobook') },
    gets: OWNED_EBOOK_GETS,
  },
  {
    name: 'library ebook -> request audiobook',
    render: () => (
      <BookDetailModal
        book={LIBRARY_BOOK}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />
    ),
    buttonName: 'Request audiobook',
    requestedButtonName: 'Audiobook requested',
    postPath: '/api/requests/books',
    expectedBody: {
      kind: 'audiobook',
      externalId: null,
      title: 'Dune',
      authors: ['Frank Herbert'],
      publishYear: 1965,
      isbn: null,
      coverUrl: null,
      provider: null,
      seriesName: null,
      seriesPosition: null,
      sourceUrl: null,
      note: '',
    },
    successResponse: { request: makeBookRequestRecord('audiobook') },
  },
  {
    name: 'library audiobook -> request ebook',
    render: () => (
      <AudiobookDetailModal
        item={LIBRARY_AUDIOBOOK}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />
    ),
    buttonName: 'Request ebook',
    requestedButtonName: 'Ebook requested',
    postPath: '/api/requests/books',
    expectedBody: {
      kind: 'ebook',
      externalId: null,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      publishYear: 2021,
      isbn: null,
      coverUrl: null,
      provider: null,
      seriesName: null,
      seriesPosition: null,
      sourceUrl: null,
      note: '',
    },
    successResponse: { request: makeBookRequestRecord('ebook') },
  },
  {
    name: 'music album',
    render: () => (
      <MusicDetailModal
        open
        detail={MUSIC_ALBUM_DETAIL}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onOpenArtist={vi.fn()}
        onRequestDiscoveryItem={vi.fn(async () => undefined)}
        onRequestCustom={async (input) => {
          await postMusicRequest(input, 'csrf-1');
          return true;
        }}
      />
    ),
    buttonName: 'Request album Discovery',
    requestedButtonName: 'Requested',
    postPath: '/api/requests/music',
    expectedBody: {
      itemType: 'album',
      title: 'Discovery',
      artist: 'Daft Punk',
      album: 'Discovery',
      coverUrl: null,
      releaseDate: '2001-03-12',
      foreignId: 'alb-1',
    },
    successResponse: { ok: true, requestId: 'req-alb-1', status: 'pending' },
  },
  {
    name: 'music track (row tool)',
    render: () => (
      <MusicDetailModal
        open
        detail={MUSIC_ALBUM_DETAIL}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onOpenArtist={vi.fn()}
        onRequestDiscoveryItem={vi.fn(async () => undefined)}
        onRequestCustom={async (input) => {
          await postMusicRequest(input, 'csrf-1');
          return true;
        }}
      />
    ),
    buttonName: 'Request track One More Time',
    requestedButtonName: 'Track One More Time requested',
    postPath: '/api/requests/music',
    expectedBody: {
      itemType: 'track',
      title: 'One More Time',
      artist: 'Daft Punk',
      album: 'Discovery',
      coverUrl: null,
      releaseDate: '2001-03-12',
      foreignId: 'trk-1',
    },
    successResponse: { ok: true, requestId: 'req-trk-1', status: 'pending' },
  },
  {
    name: 'artist discography (non-Discover host)',
    render: () => (
      <TitleActionsRoot
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialQuotas={INITIAL_QUOTAS}
        skipFetch
      >
        <OpenArtistWindow />
      </TitleActionsRoot>
    ),
    prepare: async () => {
      // The plain discography shows once the profile lookup has failed.
      await waitFor(() => {
        expect(artistProfileAsked).toBe(true);
        expect(screen.queryByText('Loading artist profile…')).toBeNull();
        screen.getByRole('button', { name: 'Request album Homework' });
      });
    },
    buttonName: 'Request album Homework',
    requestedButtonName: 'Album Homework requested',
    postPath: '/api/requests/music',
    expectedBody: {
      itemType: 'album',
      title: 'Homework',
      artist: 'Daft Punk',
      album: 'Homework',
      coverUrl: null,
      releaseDate: '1997-01-20',
      foreignId: null,
    },
    successResponse: { ok: true, requestId: 'req-alb-9', status: 'pending' },
    gets: {
      '/api/requests/music/detail/artist/art-1': () =>
        new Response(JSON.stringify(MUSIC_ARTIST_DETAIL), { status: 200 }),
      // No profile: the window falls back to the plain discography.
      '/api/requests/music/artist-profile': () => {
        artistProfileAsked = true;
        return new Response(JSON.stringify({ error: 'No profile' }), { status: 404 });
      },
      '/api/requests/music/concerts/artist': () =>
        new Response(JSON.stringify({ configured: false, items: [] }), { status: 200 }),
    },
  },
];

describe.each(CONTRACT_ROWS)(
  'request contract: $name',
  ({
    render: renderModal,
    prepare,
    buttonName,
    inflightButtonName,
    requestedButtonName,
    postPath,
    expectedBody,
    successResponse,
    gets,
  }) => {
    afterEach(() => {
      artistProfileAsked = false;
      vi.unstubAllGlobals();
    });

    it('(a)(b)(c)(f) POSTs once with expected body, blocks duplicate clicks while in flight, flips to disabled requested state, and refreshes quotas', async () => {
      let resolvePost: ((res: Response) => void) | null = null;
      const { calls } = installFetchMock(
        postPath,
        () =>
          new Promise<Response>((resolve) => {
            resolvePost = resolve;
          }),
        gets,
      );

      const { user } = renderWithTestProviders(renderModal());
      if (prepare) {
        await prepare(user);
      }

      const btn = (await screen.findByRole('button', { name: buttonName })) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);

      await user.click(btn);

      await waitFor(() => {
        expect(calls.filter((c) => c.method === 'POST' && c.path === postPath)).toHaveLength(1);
      });
      const postCall = calls.find((c) => c.method === 'POST' && c.path === postPath)!;
      expect(postCall.body).toMatchObject(expectedBody);
      expect(postCall.csrf).toBe('csrf-1');

      // (b) While in flight, the button is busy/disabled and a second click sends nothing
      const inflightBtn = screen.getByRole('button', {
        name: inflightButtonName ?? buttonName,
      }) as HTMLButtonElement;
      expect(inflightBtn.disabled).toBe(true);
      if (inflightButtonName === undefined) {
        expect(inflightBtn.getAttribute('aria-busy')).toBe('true');
      }

      await user.click(inflightBtn);
      expect(calls.filter((c) => c.method === 'POST' && c.path === postPath)).toHaveLength(1);

      resolvePost!(
        new Response(JSON.stringify(successResponse), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      // (c) After success, button shows requested state and is disabled
      const requestedBtn = (await screen.findByRole('button', {
        name: requestedButtonName,
      })) as HTMLButtonElement;
      expect(requestedBtn.disabled).toBe(true);

      // (f) Quota badge refresh is triggered after success
      await waitFor(() => {
        expect(
          calls.filter((c) => c.method === 'GET' && c.path === '/api/account/summary'),
        ).toHaveLength(1);
      });
    });

    it('(d) 409 already_requested flips to disabled requested state and shows server message', async () => {
      const serverMessage = 'This item has already been requested on the server.';
      installFetchMock(
        postPath,
        () =>
          Promise.resolve(
            new Response(JSON.stringify({ code: 'already_requested', error: serverMessage }), {
              status: 409,
              headers: { 'Content-Type': 'application/json' },
            }),
          ),
        gets,
      );

      const { user } = renderWithTestProviders(renderModal());
      if (prepare) {
        await prepare(user);
      }

      await user.click(await screen.findByRole('button', { name: buttonName }));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(serverMessage);

      const requestedBtn = (await screen.findByRole('button', {
        name: requestedButtonName,
      })) as HTMLButtonElement;
      expect(requestedBtn.disabled).toBe(true);
    });

    it('(e) 500 shows error and leaves the button enabled without refreshing quotas', async () => {
      const { calls } = installFetchMock(
        postPath,
        () =>
          Promise.resolve(
            new Response(JSON.stringify({ error: 'Upstream service failed' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            }),
          ),
        gets,
      );

      const { user } = renderWithTestProviders(renderModal());
      if (prepare) {
        await prepare(user);
      }

      await user.click(await screen.findByRole('button', { name: buttonName }));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('Upstream service failed');

      const btnAfter = screen.getByRole('button', { name: buttonName }) as HTMLButtonElement;
      expect(btnAfter.disabled).toBe(false);
      expect(
        calls.filter((c) => c.method === 'GET' && c.path === '/api/account/summary'),
      ).toHaveLength(0);
    });
  },
);

describe('request contract: oversized book metadata', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clamps 25 authors and a long title before POSTing', async () => {
    const { calls } = installFetchMock(
      '/api/requests/books',
      () =>
        new Response(JSON.stringify({ request: makeBookRequestRecord('ebook') }), { status: 201 }),
    );
    const authors = Array.from({ length: 25 }, (_, i) => `Writer ${i + 1}`);
    const { user } = renderWithTestProviders(
      <BookRequestModal
        book={{ ...DISCOVER_BOOK, title: 't'.repeat(300), authors }}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Request eBook' }));

    await screen.findByRole('button', { name: 'eBook Requested' });
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/requests/books');
    expect(post?.body).toMatchObject({ title: 't'.repeat(240), authors: authors.slice(0, 20) });
  });
});
