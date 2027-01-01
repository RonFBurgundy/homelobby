// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BookRequestRecord,
  MediaBackendInfo,
  MusicRequestRecord,
  SeerrRequestRecord,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import type { DetailRef } from '../../../../detail';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { MyRequestsView } from '../../../views/MyRequestsView';
import { SeerrRequestsPanel } from '../../../views/requests/SeerrRequestsPanel';
import { TrackseerrRequestsPanel } from '../../../views/requests/TrackseerrRequestsPanel';
import { openViewOptions, pick } from '../../../../test/viewOptions';

const BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: false, cancelOwn: true },
  viewer: { request4kMovie: false, request4kTv: false },
};

const FEATURES: ReadonlySet<string> = new Set(['movies_tv', 'music', 'books']);

function mediaRecord(over: Partial<SeerrRequestRecord>): SeerrRequestRecord {
  return {
    id: 11,
    mediaType: 'movie',
    mediaId: 603,
    title: 'The Matrix',
    posterUrl: null,
    releaseDate: '1999-03-31',
    status: 'pending',
    mediaStatus: 'unknown',
    is4k: false,
    seasons: [],
    requestedBy: 'sam',
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-03-01T00:00:00Z',
    ...over,
  };
}

const TV_RECORD = mediaRecord({
  id: 12,
  mediaType: 'tv',
  mediaId: 1396,
  title: 'Breaking Bad',
  seasons: [1],
  requestedByViewer: true,
  createdAt: '2026-03-02T00:00:00Z',
});

function musicRecord(over: Partial<MusicRequestRecord>): MusicRequestRecord {
  return {
    id: 'm1',
    userId: '7',
    requestedBy: 'sam',
    itemType: 'album',
    title: 'Discovery',
    artist: 'Daft Punk',
    album: null,
    coverUrl: null,
    status: 'pending',
    currentQuality: null,
    statusMessage: null,
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-02-01T00:00:00Z',
    group: null,
    ...over,
  };
}

const BOOK_RECORD: BookRequestRecord = {
  id: 5,
  userId: 7,
  username: 'sam',
  kind: 'ebook',
  externalId: 'OL1W',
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
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

interface Data {
  media: SeerrRequestRecord[];
  music: MusicRequestRecord[];
  books: BookRequestRecord[];
}

function listRoutes(data: Data): FetchRoutes {
  return {
    'GET /api/requests/media/requests': () => ({
      configured: true,
      scope: 'mine',
      requests: data.media,
      totalResults: data.media.length,
      hasMore: false,
      seerrUrl: null,
    }),
    'GET /api/requests/music/requests': () => ({
      configured: true,
      scope: 'mine',
      requests: data.music,
      total: data.music.length,
      hasMore: false,
      trackseerrUrl: null,
    }),
    'GET /api/requests/books': () => ({
      configured: true,
      scope: 'mine',
      requests: data.books,
      hasMore: false,
      shelfmarkUrl: null,
    }),
  };
}

function renderView(options: { isAdmin?: boolean; openDetail?: (ref: DetailRef) => void } = {}) {
  return renderWithProviders(
    <TitleActionsProvider
      csrfToken="csrf-1"
      userId={7}
      username="sam"
      isAdmin={options.isAdmin ?? false}
      navigate={vi.fn()}
      openDetail={options.openDetail ?? vi.fn()}
      mediaBackend={BACKEND}
      initialIssueProviders={[]}
      initialQuotas={[]}
      skipFetch
    >
      <MyRequestsView
        active
        csrfToken="csrf-1"
        userId={7}
        isAdmin={options.isAdmin ?? false}
        availableFeatures={FEATURES}
      />
    </TitleActionsProvider>,
  );
}

function row(title: string): HTMLElement {
  const el = screen.getByText(title).closest('li');
  if (el === null) throw new Error(`No row for ${title}`);
  return el;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('MyRequestsView', () => {
  const full = (): Data => ({
    media: [mediaRecord({ canCancel: true })],
    music: [musicRecord({ canCancel: true })],
    books: [{ ...BOOK_RECORD, canCancel: true }],
  });

  it('domain pills narrow the list to one source', async () => {
    stubFetch(listRoutes(full()));
    const { user } = renderView();
    await screen.findByText('The Matrix');
    expect(screen.getByText('Discovery')).toBeTruthy();
    expect(screen.getByText('Dune')).toBeTruthy();

    await pick(user, 'Music');
    expect(screen.getByText('Discovery')).toBeTruthy();
    expect(screen.queryByText('The Matrix')).toBeNull();
    expect(screen.queryByText('Dune')).toBeNull();

    await pick(user, 'Books & Audio');
    expect(screen.getByText('Dune')).toBeTruthy();
    expect(screen.queryByText('Discovery')).toBeNull();
  });

  it('a regular user only loads their own requests and has no owner filter', async () => {
    const { calls } = stubFetch(listRoutes(full()));
    const { user } = renderView();
    await screen.findByText('The Matrix');
    const popover = await openViewOptions(user);
    expect(within(popover).queryByRole('button', { name: 'Everyone' })).toBeNull();
    expect(calls.map((c) => c.url).every((url) => url.includes('scope=mine'))).toBe(true);
  });

  it('an admin sees everyone with requester names and can switch to Mine', async () => {
    const { calls } = stubFetch(listRoutes(full()));
    const { user } = renderView({ isAdmin: true });
    await screen.findByText('The Matrix');
    expect(within(row('The Matrix')).getByText(/Requested by sam/)).toBeTruthy();
    expect(calls.some((c) => c.url.includes('scope=all'))).toBe(true);

    await pick(user, 'Mine');
    await waitFor(() => expect(calls.some((c) => c.url.includes('scope=mine'))).toBe(true));
    await waitFor(() =>
      expect(within(row('The Matrix')).queryByText(/Requested by sam/)).toBeNull(),
    );
  });

  it.each([
    ['The Matrix', 'DELETE', '/api/requests/media/requests/11'],
    ['Discovery', 'DELETE', '/api/requests/music/requests/m1'],
    ['Dune', 'DELETE', '/api/requests/books/5'],
  ])('Cancel on %s requires two taps, sends the DELETE and drops the row', async (title, method, path) => {
    const data = full();
    const { calls } = stubFetch({ ...listRoutes(data), [`${method} ${path}`]: { ok: true } });
    const { user } = renderView();
    await screen.findByText(title);

    await user.click(within(row(title)).getByRole('button', { name: 'Cancel' }));
    expect(calls.some((c) => c.method === method)).toBe(false);
    await user.click(within(row(title)).getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(title)).toBeNull());
    expect(calls.filter((c) => c.method === method && c.path === path)).toHaveLength(1);
  });

  it('a failed cancel keeps the row and leaves Cancel usable', async () => {
    stubFetch({
      ...listRoutes(full()),
      'DELETE /api/requests/books/5': () => {
        throw new Error('Upstream refused');
      },
    });
    const { user } = renderView();
    await screen.findByText('Dune');

    await user.click(within(row('Dune')).getByRole('button', { name: 'Cancel' }));
    await user.click(within(row('Dune')).getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Upstream refused')).toBeTruthy();
    const cancel = within(row('Dune')).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
  });

  it('bulk cancel arms on first tap, disarms on Escape, then deletes each pending track on second tap', async () => {
    const group = { id: 'g1', kind: 'playlist' as const, label: 'Road trip' };
    const data: Data = {
      media: [],
      books: [],
      music: [
        musicRecord({ id: 't1', itemType: 'track', title: 'One', group, canCancel: true }),
        musicRecord({ id: 't2', itemType: 'track', title: 'Two', group, canCancel: true }),
      ],
    };
    const { calls } = stubFetch({
      ...listRoutes(data),
      'DELETE /api/requests/music/requests/t1': { ok: true },
      'DELETE /api/requests/music/requests/t2': { ok: true },
    });
    const { user } = renderView();
    await screen.findByText('Road trip');

    await user.click(screen.getByRole('button', { name: 'Show 2' }));
    expect(screen.getByText('One')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel pending' }));
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Cancel pending' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Cancel pending' }));
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Cancelled 2 requests.')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
      '/api/requests/music/requests/t1',
      '/api/requests/music/requests/t2',
    ]);
  });

  it('View title on a movie opens its window', async () => {
    const { calls } = stubFetch({
      ...listRoutes(full()),
      'GET /api/requests/media/detail/movie/603': {
        id: 603,
        mediaType: 'movie',
        title: 'The Matrix',
        tagline: null,
        overview: 'A hacker learns the truth.',
        releaseDate: '1999-03-31',
        runtime: 136,
        voteAverage: null,
        posterUrl: null,
        backdropUrl: null,
        genres: [],
        status: 'pending',
        status4k: 'unknown',
        releaseStatus: null,
        seasons: [],
      },
    });
    const { user } = renderView();
    await screen.findByText('The Matrix');

    await user.click(within(row('The Matrix')).getByRole('button', { name: 'View title' }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('A hacker learns the truth.')).toBeTruthy();
    expect(calls.some((c) => c.path === '/api/requests/media/detail/movie/603')).toBe(true);
  });

  it('View title on a book opens that book window over the requests page', async () => {
    stubFetch(listRoutes(full()));
    const openDetail = vi.fn<(ref: DetailRef) => void>();
    const { user } = renderView({ openDetail });
    await screen.findByText('Dune');

    await user.click(within(row('Dune')).getByRole('button', { name: 'View Dune' }));

    const dialog = await screen.findByRole('dialog', { name: 'Dune' });
    expect(within(dialog).getByRole('button', { name: 'Close book request modal' })).toBeTruthy();
    expect(openDetail).not.toHaveBeenCalled();
  });

  it('Edit seasons on a pending TV request PUTs the chosen seasons', async () => {
    const { calls } = stubFetch({
      ...listRoutes({ media: [TV_RECORD], music: [], books: [] }),
      'GET /api/requests/media/detail/tv/1396': {
        id: 1396,
        mediaType: 'tv',
        title: 'Breaking Bad',
        tagline: null,
        overview: '',
        releaseDate: null,
        runtime: null,
        voteAverage: null,
        posterUrl: null,
        backdropUrl: null,
        genres: [],
        status: 'pending',
        status4k: 'unknown',
        releaseStatus: null,
        seasons: [1, 2].map((n) => ({
          seasonNumber: n,
          name: `Season ${n}`,
          episodeCount: 7,
          airDate: null,
          status: 'unknown',
        })),
      },
      'PUT /api/requests/media/requests/12/seasons': { ...TV_RECORD, seasons: [1, 2] },
    });
    const { user } = renderView();
    await screen.findByText('Breaking Bad');

    await user.click(within(row('Breaking Bad')).getByRole('button', { name: 'Edit seasons' }));
    const save = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(screen.getByLabelText(/Season 2/));
    await user.click(save);

    expect(await screen.findByText('Seasons updated.')).toBeTruthy();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.path).toBe('/api/requests/media/requests/12/seasons');
    expect(JSON.parse(String(put?.init?.body))).toEqual({ seasons: [1, 2] });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
  });

  it('Cancel in the season editor closes it without saving', async () => {
    const { calls } = stubFetch({
      ...listRoutes({ media: [TV_RECORD], music: [], books: [] }),
      'GET /api/requests/media/detail/tv/1396': () => {
        throw new Error('Seasons unavailable');
      },
    });
    const { user } = renderView();
    await screen.findByText('Breaking Bad');
    const edit = () => within(row('Breaking Bad')).getByRole('button', { name: 'Edit seasons' });

    await user.click(edit());
    expect((await screen.findByRole('alert')).textContent).toContain('Seasons unavailable');
    await user.click(edit());
    expect(screen.queryByText('Seasons unavailable')).toBeNull();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});

describe('SeerrRequestsPanel', () => {
  const movie = (id: number, title: string) => ({
    id,
    mediaType: 'movie',
    title,
    overview: '',
    releaseDate: '2020-01-01',
    posterUrl: null,
    voteAverage: null,
    status: 'unknown',
  });
  const page = (results: unknown[], pageNo: number, totalPages: number) => ({
    configured: true,
    feed: 'movies',
    query: '',
    page: pageNo,
    totalPages,
    results,
  });
  const routes = (): FetchRoutes => ({
    'GET /api/requests/media/home': {
      configured: true,
      rows: [{ key: 'movies', title: 'Popular movies', feed: 'movies', items: [movie(1, 'Alpha')] }],
    },
    'GET /api/requests/media/genres/movie': {
      configured: true,
      mediaType: 'movie',
      genres: [{ id: 28, name: 'Action' }],
    },
    'GET /api/requests/media/genres/tv': { configured: true, mediaType: 'tv', genres: [] },
    'GET /api/requests/media/genre/movie/28?page=1': page([movie(2, 'Bravo')], 1, 2),
    'GET /api/requests/media/genre/movie/28?page=2': page([movie(3, 'Charlie')], 2, 2),
    'GET /api/requests/media?q=zed': page([movie(4, 'Zed')], 1, 2),
    'GET /api/requests/media?q=zed&page=2': page([movie(5, 'Zed Two')], 2, 2),
  });

  const renderPanel = () =>
    renderWithProviders(<SeerrRequestsPanel active csrfToken="csrf-1" userId={7} />);

  it('genre chip shows a grid, pages through it and goes back', async () => {
    stubFetch(routes());
    const { user } = renderPanel();
    await screen.findByText('Alpha');

    await user.click(await screen.findByRole('button', { name: 'Genres' }));
    await user.click(screen.getByRole('button', { name: 'Action' }));
    await user.keyboard('{Escape}');
    expect(await screen.findByText('Bravo')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Charlie')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Discover' }));
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(screen.queryByText('Bravo')).toBeNull();
  });

  it('search shows results, loads more, and Clear search restores the rails', async () => {
    stubFetch(routes());
    const { user } = renderPanel();
    await screen.findByText('Alpha');

    await user.type(screen.getByLabelText('Search movies and TV shows'), 'zed');
    expect(await screen.findByText('Zed')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load more results' }));
    expect(await screen.findByText('Zed Two')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByText('Alpha')).toBeTruthy();
  });

  it('the TV toggle loads TV genres and Refresh asks for fresh rails', async () => {
    const { calls } = stubFetch(routes());
    const { user } = renderPanel();
    await screen.findByText('Alpha');

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/api/requests/media/home').length).toBeGreaterThan(1),
    );

    await user.click(screen.getByRole('button', { name: 'TV' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/requests/media/genres/tv')).toBe(true),
    );
  });
});

describe('TrackseerrRequestsPanel sections', () => {
  it('switches between Playlists, Mixes and Concerts, and Refresh reloads', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/music/playlists': { configured: true, playlists: [], trackseerrUrl: null },
      'GET /api/requests/music/plex-playlists': { configured: true, playlists: [] },
      'GET /api/requests/music/mixes': { configured: true, mixes: [], maxMixes: 10 },
    });
    const { user } = renderWithProviders(
      <TrackseerrRequestsPanel active csrfToken="csrf-1" userId={7} />,
    );
    expect(await screen.findByText('No synced playlists found')).toBeTruthy();
    const playlistCalls = () =>
      calls.filter((c) => c.path === '/api/requests/music/playlists').length;
    const before = playlistCalls();
    await user.click(screen.getByRole('button', { name: 'Refresh music' }));
    await waitFor(() => expect(playlistCalls()).toBe(before + 1));

    await user.click(screen.getByRole('tab', { name: 'Mixes' }));
    expect(await screen.findByRole('button', { name: 'Add mix' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add playlist' })).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Concerts' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add mix' })).toBeNull());

    await user.click(screen.getByRole('tab', { name: 'Playlists' }));
    expect(await screen.findByRole('button', { name: 'Add playlist' })).toBeTruthy();
  });
});
