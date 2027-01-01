// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { useEffect, useMemo } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Film } from 'lucide-react';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookRequestRecord,
  MusicDiscoveryItem,
  ViewerRequest,
  MediaBackendInfo,
  MusicRequestRecord,
  RecentRequestItem,
  SeerrRequestRecord,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import {
  DetailHost,
  audiobookRef,
  bookRef,
  createDefaultDetailRegistry,
  discoverBookRef,
  useDetailHost,
  type DetailOpenExtras,
  type DetailRef,
} from '../../../detail';
import { FeaturesProvider } from '../../../features';
import { libraryFormatKey, libraryFormatsStore } from '../../../hooks/useLibraryFormats';
import {
  createDefaultRequestUiRegistry,
  type RequestUiAdapter,
  type RequestUiRegistry,
} from '../../../requests';
import { cancelRequestItem } from '../../../services';
import { errorResponse, renderWithProviders, stubFetch, type FetchCall, type FetchRoutes } from '../../../test/dom';
import { DiscoverView } from '../../views/DiscoverView';
import { MyRequestsView } from '../../views/MyRequestsView';
import { openViewOptions } from '../../../test/viewOptions';

const NOTE = 'Removes the request. A download already started keeps going.';
const CSRF = 'csrf-cancel';
const FEATURES: ReadonlySet<string> = new Set(['movies_tv', 'music', 'books']);

function backend(id: string): MediaBackendInfo {
  return {
    id,
    label: id,
    capabilities: { editSeasons: true, request4k: false, cancelOwn: true },
    viewer: { request4kMovie: false, request4kTv: false },
  };
}

interface Cap {
  readonly canCancel: boolean;
  readonly cancelRemovesRecordOnly: boolean;
}

function media(over: Partial<SeerrRequestRecord>): SeerrRequestRecord {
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

function music(over: Partial<MusicRequestRecord>): MusicRequestRecord {
  return {
    id: 'm1',
    userId: '7',
    requestedBy: 'sam',
    itemType: 'track',
    title: 'Voyager',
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

function book(over: Partial<BookRequestRecord>): BookRequestRecord {
  return {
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
    ...over,
  };
}

interface Data {
  readonly media?: SeerrRequestRecord[];
  readonly music?: MusicRequestRecord[];
  readonly books?: BookRequestRecord[];
}

function listRoutes(data: Data): FetchRoutes {
  const base = { configured: true, scope: 'mine', hasMore: false };
  return {
    'GET /api/requests/media/requests': () => ({
      ...base,
      requests: data.media ?? [],
      totalResults: data.media?.length ?? 0,
      seerrUrl: null,
    }),
    'GET /api/requests/music/requests': () => ({
      ...base,
      requests: data.music ?? [],
      total: data.music?.length ?? 0,
      trackseerrUrl: null,
    }),
    'GET /api/requests/books': () => ({ ...base, requests: data.books ?? [], shelfmarkUrl: null }),
  };
}

function providerProps(mediaBackend: string, isAdmin: boolean) {
  return {
    csrfToken: CSRF,
    userId: 7,
    username: 'sam',
    isAdmin,
    navigate: vi.fn(),
    openDetail: vi.fn(),
    mediaBackend: backend(mediaBackend),
    initialIssueProviders: [],
    initialQuotas: [],
    skipFetch: true,
  };
}

function renderRequests(
  options: { mediaBackend?: string; isAdmin?: boolean; registry?: RequestUiRegistry } = {},
) {
  const isAdmin = options.isAdmin ?? false;
  return renderWithProviders(
    <TitleActionsProvider {...providerProps(options.mediaBackend ?? 'seerr', isAdmin)}>
      <MyRequestsView
        active
        csrfToken={CSRF}
        userId={7}
        isAdmin={isAdmin}
        availableFeatures={FEATURES}
        {...(options.registry ? { registry: options.registry } : {})}
      />
    </TitleActionsProvider>,
  );
}

function row(title: string): HTMLElement {
  const el = screen.getByText(title).closest('li');
  if (el === null) throw new Error(`No row for ${title}`);
  return el;
}

function deletes(calls: readonly FetchCall[]): FetchCall[] {
  return calls.filter((c) => c.method === 'DELETE');
}

function expectOneDelete(calls: readonly FetchCall[], path: string): void {
  const sent = deletes(calls);
  expect(sent.map((c) => c.path)).toEqual([path]);
  expect(new Headers(sent[0]?.init?.headers).get('x-csrf-token')).toBe(CSRF);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// --- Requests page rows ---------------------------------------------------------------

interface RowCase {
  readonly name: string;
  readonly mediaBackend?: string;
  readonly title: string;
  readonly path: string;
  readonly data: (cap: Cap) => Data;
}

const ROW_CASES: readonly RowCase[] = [
  {
    name: 'seerr movie',
    title: 'The Matrix',
    path: '/api/requests/media/requests/11',
    data: (cap) => ({ media: [media({ status: 'approved', ...cap })] }),
  },
  {
    name: 'seerr tv',
    title: 'Breaking Bad',
    path: '/api/requests/media/requests/12',
    data: (cap) => ({
      media: [media({ id: 12, mediaType: 'tv', title: 'Breaking Bad', seasons: [1], ...cap })],
    }),
  },
  {
    name: 'ombi',
    mediaBackend: 'ombi',
    title: 'Arrival',
    path: '/api/requests/media/requests/13',
    data: (cap) => ({ media: [media({ id: 13, title: 'Arrival', status: 'approved', ...cap })] }),
  },
  {
    name: 'trackseerr track',
    title: 'Voyager',
    path: '/api/requests/music/requests/m1',
    data: (cap) => ({ music: [music({ status: 'downloading', ...cap })] }),
  },
  {
    name: 'ebook',
    title: 'Dune',
    path: '/api/requests/books/5',
    data: (cap) => ({ books: [book({ status: 'approved', ...cap })] }),
  },
  {
    name: 'audiobook',
    title: 'Emma',
    path: '/api/requests/books/6',
    data: (cap) => ({ books: [book({ id: 6, kind: 'audiobook', title: 'Emma', ...cap })] }),
  },
];

describe('cancel contract: Requests page rows', () => {
  it.each(ROW_CASES)('$name: canCancel renders a two-tap cancel that sends one DELETE', async (c) => {
    const data = c.data({ canCancel: true, cancelRemovesRecordOnly: false });
    const { calls } = stubFetch({ ...listRoutes(data), [`DELETE ${c.path}`]: { ok: true } });
    const { user } = renderRequests(c.mediaBackend ? { mediaBackend: c.mediaBackend } : {});
    await screen.findByText(c.title);

    const cancel = within(row(c.title)).getByRole('button', { name: 'Cancel' });
    expect(cancel.getAttribute('title')).not.toBe(NOTE);
    await user.click(cancel);
    expect(deletes(calls)).toHaveLength(0);
    await user.click(within(row(c.title)).getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(c.title)).toBeNull());
    expectOneDelete(calls, c.path);
  });

  it.each(ROW_CASES)('$name: canCancel false renders no cancel control', async (c) => {
    stubFetch(listRoutes(c.data({ canCancel: false, cancelRemovesRecordOnly: false })));
    renderRequests(c.mediaBackend ? { mediaBackend: c.mediaBackend } : {});
    await screen.findByText(c.title);
    expect(within(row(c.title)).queryByRole('button', { name: /cancel/i })).toBeNull();
  });

  it.each(ROW_CASES)('$name: record-only removal is explained and toasted', async (c) => {
    const data = c.data({ canCancel: true, cancelRemovesRecordOnly: true });
    stubFetch({ ...listRoutes(data), [`DELETE ${c.path}`]: { ok: true } });
    const { user } = renderRequests(c.mediaBackend ? { mediaBackend: c.mediaBackend } : {});
    await screen.findByText(c.title);

    const cancel = within(row(c.title)).getByRole('button', { name: 'Cancel' });
    expect(cancel.getAttribute('title')).toBe(NOTE);
    await user.click(cancel);
    await user.click(within(row(c.title)).getByRole('button', { name: 'Are you sure?' }));
    expect(await screen.findByText('Request removed.')).toBeTruthy();
  });

  const GROUP = { id: 'g1', kind: 'playlist' as const, label: 'Road trip' };
  const groupData = (first: Cap, second: Cap, status = 'pending'): Data => ({
    music: [
      music({ id: 't1', title: 'One', group: GROUP, status, ...first }),
      music({ id: 't2', title: 'Two', group: GROUP, status, ...second }),
    ],
  });
  const YES: Cap = { canCancel: true, cancelRemovesRecordOnly: false };
  const NO: Cap = { canCancel: false, cancelRemovesRecordOnly: false };
  const RECORD_ONLY: Cap = { canCancel: true, cancelRemovesRecordOnly: true };

  it('trackseerr group: cancels only the members the server allows, after two taps', async () => {
    const path = '/api/requests/music/requests/t1';
    const { calls } = stubFetch({
      ...listRoutes(groupData(YES, NO)),
      [`DELETE ${path}`]: { ok: true },
    });
    const { user } = renderRequests();
    await screen.findByText('Road trip');

    await user.click(screen.getByRole('button', { name: 'Cancel pending' }));
    expect(deletes(calls)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Cancelled 1 request.')).toBeTruthy();
    expectOneDelete(calls, path);
  });

  it('trackseerr group: in-progress members read "Cancel requests" and carry the record-only note', async () => {
    stubFetch({
      ...listRoutes(groupData(RECORD_ONLY, RECORD_ONLY, 'downloading')),
      'DELETE /api/requests/music/requests/t1': { ok: true },
      'DELETE /api/requests/music/requests/t2': { ok: true },
    });
    const { user } = renderRequests();
    await screen.findByText('Road trip');

    expect(screen.queryByRole('button', { name: 'Cancel pending' })).toBeNull();
    const cancel = screen.getByRole('button', { name: 'Cancel requests' });
    expect(cancel.getAttribute('title')).toBe(NOTE);
    await user.click(cancel);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(await screen.findByText('Removed 2 requests.')).toBeTruthy();
  });

  it('trackseerr group: no member cancellable means no group control', async () => {
    stubFetch(listRoutes(groupData(NO, NO)));
    renderRequests();
    await screen.findByText('Road trip');
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
  });

  it('admin Everyone tab shows cancel on another user\'s row only when the record says so', async () => {
    stubFetch(
      listRoutes({
        media: [
          media({ title: 'Allowed', requestedBy: 'bob', status: 'approved', canCancel: true }),
          media({ id: 12, title: 'Refused', requestedBy: 'bob', canCancel: false }),
        ],
      }),
    );
    const { user } = renderRequests({ isAdmin: true });
    await screen.findByText('Allowed');
    const popover = await openViewOptions(user);
    expect(
      within(popover).getByRole('button', { name: 'Everyone' }).getAttribute('aria-pressed'),
    ).toBe('true');
    await user.keyboard('{Escape}');
    expect(within(row('Allowed')).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(within(row('Refused')).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('a registered fake source gets a working cancel with no core change', async () => {
    const fake: RequestUiAdapter = {
      id: 'fakeflix',
      domain: 'fake',
      label: 'Fakeflix',
      icon: Film,
      order: 40,
      useItems: ({ runCancel, csrfToken }) => ({
        items: useMemo(
          () => [
            {
              key: 'fake-9',
              adapterId: 'fakeflix',
              domain: 'fake',
              domainLabel: 'Fake',
              title: 'Imaginary',
              subtitle: 'Fakeflix',
              coverUrl: null,
              status: 'processing' as const,
              createdAt: '2026-04-01T00:00:00Z',
              sortTime: Date.parse('2026-04-01T00:00:00Z'),
              canCancel: true,
              cancelRemovesRecordOnly: true,
              onCancel: () =>
                runCancel('fake-9', () => cancelRequestItem('fakeflix', 'fake:9', csrfToken ?? ''), true),
              issueTarget: null,
              groupId: null,
              groupKind: null,
              groupLabel: null,
            },
          ],
          [runCancel, csrfToken],
        ),
        loading: false,
        loadingMore: false,
        error: null,
        loadMoreError: null,
        hasMore: false,
        configured: true,
        loadMore: async () => undefined,
        refresh: async () => undefined,
      }),
    };
    const path = '/api/requests/item/fakeflix/fake%3A9';
    const { calls } = stubFetch({ ...listRoutes({}), [`DELETE ${path}`]: { ok: true } });
    const { user } = renderRequests({ registry: createDefaultRequestUiRegistry().register(fake) });
    await screen.findByText('Imaginary');

    await user.click(within(row('Imaginary')).getByRole('button', { name: 'Cancel' }));
    await user.click(within(row('Imaginary')).getByRole('button', { name: 'Are you sure?' }));
    expect(await screen.findByText('Request removed.')).toBeTruthy();
    expectOneDelete(calls, path);
  });
});

// --- Title windows -------------------------------------------------------------------

function Harness({
  target,
  extras,
  isAdmin,
  onChanged,
}: {
  readonly target: DetailRef;
  readonly extras?: DetailOpenExtras;
  readonly isAdmin: boolean;
  readonly onChanged: () => void;
}): JSX.Element {
  const host = useDetailHost();
  const registry = useMemo(() => createDefaultDetailRegistry({ onChanged }), [onChanged]);
  const { openDetail } = host;
  useEffect(() => openDetail(target, extras), [openDetail, target, extras]);
  return (
    <DetailHost
      registry={registry}
      state={host}
      csrfToken={CSRF}
      isAdmin={isAdmin}
      onNavigate={() => undefined}
    />
  );
}

function renderWindow(
  target: DetailRef,
  options: { mediaBackend?: string; isAdmin?: boolean; extras?: DetailOpenExtras } = {},
) {
  const onChanged = vi.fn();
  const isAdmin = options.isAdmin ?? false;
  const result = renderWithProviders(
    <TitleActionsProvider {...providerProps(options.mediaBackend ?? 'seerr', isAdmin)}>
      <Harness
        target={target}
        isAdmin={isAdmin}
        onChanged={onChanged}
        {...(options.extras ? { extras: options.extras } : {})}
      />
    </TitleActionsProvider>,
  );
  return { ...result, onChanged };
}

function requestItem(over: Partial<RecentRequestItem>): RecentRequestItem {
  return {
    id: 'seerr:11',
    sourceId: 'seerr',
    domain: 'media',
    mediaType: 'movie',
    externalId: '603',
    title: 'The Matrix',
    subtitle: null,
    imageUrl: null,
    status: 'processing',
    requestedBy: 'sam',
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-03-01T00:00:00Z',
    group: null,
    book: null,
    ...over,
  };
}

const WINDOW_CASES: readonly { readonly name: string; readonly item: RecentRequestItem }[] = [
  { name: 'seerr movie', item: requestItem({ status: 'pending' }) },
  { name: 'seerr tv', item: requestItem({ id: 'seerr:12', mediaType: 'tv', title: 'Breaking Bad' }) },
  { name: 'ombi', item: requestItem({ id: 'ombi:13', sourceId: 'ombi', title: 'Arrival' }) },
  {
    name: 'trackseerr track',
    item: requestItem({
      id: 'music:m1',
      sourceId: 'trackseerr',
      domain: 'music',
      mediaType: 'track',
      title: 'Voyager',
    }),
  },
  {
    name: 'trackseerr group',
    item: requestItem({
      id: 'music-group:7|g1',
      sourceId: 'trackseerr',
      domain: 'music',
      mediaType: 'track',
      title: 'Road trip',
      status: 'partially_available',
      group: { id: 'g1', kind: 'batch', label: 'Road trip', count: 2, availableCount: 1 },
    }),
  },
  {
    name: 'ebook',
    item: requestItem({
      id: 'book:5',
      sourceId: 'books',
      domain: 'books',
      mediaType: 'book',
      title: 'Dune',
    }),
  },
  {
    name: 'audiobook',
    item: requestItem({
      id: 'book:6',
      sourceId: 'books',
      domain: 'books',
      mediaType: 'audiobook',
      title: 'Emma',
    }),
  },
  {
    name: 'fake extra source',
    item: requestItem({
      id: 'fake:9',
      sourceId: 'fakeflix',
      domain: 'fake',
      mediaType: 'thing',
      title: 'Imaginary',
      requestedBy: 'bob',
    }),
  },
];

function itemPath(item: RecentRequestItem): string {
  return `/api/requests/item/${item.sourceId}/${encodeURIComponent(item.id)}`;
}

function openItem(item: RecentRequestItem, isAdmin = false) {
  return renderWindow(
    { provider: 'requests', kind: 'item', id: `${item.sourceId}:${item.id}` },
    { isAdmin, mediaBackend: item.sourceId === 'ombi' ? 'ombi' : 'seerr' },
  );
}

/** The cancel control sits on the split button itself or in its menu. */
async function findCancel(user: UserEvent, title: string): Promise<HTMLElement | null> {
  // Wait for the loaded window, not the loader, so "no cancel" is never a vacuous pass.
  await screen.findAllByRole('heading', { name: title });
  const dialog = screen.getByRole('dialog');
  const direct = within(dialog).queryByRole('button', { name: 'Cancel request' });
  if (direct !== null) return direct;
  const more = within(dialog).queryByRole('button', { name: 'More request options' });
  if (more === null) return null;
  await user.click(more);
  return within(await screen.findByRole('menu')).queryByRole('menuitem', { name: 'Cancel request' });
}

function armed(): HTMLElement {
  return (
    screen.queryByRole('menuitem', { name: 'Are you sure?' }) ??
    screen.getByRole('button', { name: 'Are you sure?' })
  );
}

describe('cancel contract: request windows', () => {
  it.each(WINDOW_CASES)('$name: two taps send one generic DELETE, then reload and close', async ({ item }) => {
    const withCap = { ...item, canCancel: true };
    const path = itemPath(item);
    const { calls } = stubFetch({ [`GET ${path}`]: withCap, [`DELETE ${path}`]: { ok: true } });
    const { user, onChanged } = openItem(withCap, item.requestedBy !== 'sam');

    const cancel = await findCancel(user, item.title);
    expect(cancel).not.toBeNull();
    expect(cancel?.getAttribute('title')).not.toBe(NOTE);
    await user.click(cancel as HTMLElement);
    expect(deletes(calls)).toHaveLength(0);
    await user.click(armed());

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onChanged).toHaveBeenCalledTimes(1);
    expectOneDelete(calls, path);
  });

  it.each(WINDOW_CASES)('$name: canCancel false offers no cancel', async ({ item }) => {
    stubFetch({ [`GET ${itemPath(item)}`]: item });
    const { user } = openItem(item, true);
    expect(await findCancel(user, item.title)).toBeNull();
  });

  it.each(WINDOW_CASES)('$name: record-only removal is explained and toasted', async ({ item }) => {
    const withCap = { ...item, canCancel: true, cancelRemovesRecordOnly: true };
    const path = itemPath(item);
    stubFetch({ [`GET ${path}`]: withCap, [`DELETE ${path}`]: { ok: true } });
    const { user } = openItem(withCap, true);

    const cancel = await findCancel(user, item.title);
    expect(cancel?.getAttribute('title')).toBe(NOTE);
    await user.click(cancel as HTMLElement);
    await user.click(armed());
    expect(await screen.findByText('Request removed.')).toBeTruthy();
  });
});

describe('cancel contract: movie window opened from a recent request card', () => {
  const detail = {
    id: 603,
    mediaType: 'movie',
    mediaDbId: 1,
    title: 'The Matrix',
    tagline: null,
    overview: 'A hacker learns the truth.',
    posterUrl: null,
    backdropUrl: null,
    releaseDate: '1999-03-31',
    runtime: 136,
    voteAverage: null,
    genres: [],
    status: 'processing',
    status4k: 'unknown',
    releaseStatus: null,
    seasons: [],
    trailerUrl: null,
    cast: [],
    recommendations: [],
  };
  const ref: DetailRef = { provider: 'seerr', kind: 'movie', id: '603' };
  const path = '/api/requests/item/seerr/seerr%3A11';

  it('an admin cancels another user\'s processing request when the server allows it', async () => {
    const extras = {
      existingRequest: requestItem({
        requestedBy: 'bob',
        canCancel: true,
        cancelRemovesRecordOnly: true,
      }),
    };
    const { calls } = stubFetch({
      'GET /api/requests/media/detail/movie/603': detail,
      [`DELETE ${path}`]: { ok: true },
    });
    const { user, onChanged } = renderWindow(ref, { isAdmin: true, extras });
    await screen.findByText('A hacker learns the truth.');

    const cancel = await findCancel(user, 'The Matrix');
    expect(cancel?.getAttribute('title')).toBe(NOTE);
    await user.click(cancel as HTMLElement);
    expect(deletes(calls)).toHaveLength(0);
    await user.click(armed());

    expect(await screen.findByText('Request removed.')).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expectOneDelete(calls, path);
  });

  it('own pending request offers no cancel when the server says canCancel false', async () => {
    const extras = { existingRequest: requestItem({ status: 'pending', canCancel: false }) };
    stubFetch({ 'GET /api/requests/media/detail/movie/603': detail });
    const { user } = renderWindow(ref, { extras });
    await screen.findByText('A hacker learns the truth.');
    expect(await findCancel(user, 'The Matrix')).toBeNull();
  });
});

// --- Catalogue windows: opened from a row, and right after requesting -------------------

const OVERVIEW = 'A hacker learns the truth.';

function seerrDetail(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 603,
    mediaType: 'movie',
    mediaDbId: 1,
    title: 'The Matrix',
    tagline: null,
    overview: OVERVIEW,
    posterUrl: null,
    backdropUrl: null,
    releaseDate: '1999-03-31',
    runtime: 136,
    voteAverage: null,
    genres: [],
    status: 'unknown',
    status4k: 'unknown',
    releaseStatus: null,
    seasons: [],
    trailerUrl: null,
    cast: [],
    recommendations: [],
    ...over,
  };
}

function season(seasonNumber: number, status: string): Record<string, unknown> {
  return {
    seasonNumber,
    name: `Season ${seasonNumber}`,
    episodeCount: 8,
    status,
    posterUrl: null,
    airDate: null,
  };
}

function albumDetail(status: string | null): Record<string, unknown> {
  return {
    kind: 'album',
    id: 'deezer:album:1',
    title: 'Discovery',
    artist: 'Daft Punk',
    coverUrl: null,
    releaseDate: null,
    status,
    artistDiscoveryId: null,
    tracks: [
      { id: 't1', title: 'One More Time', trackNumber: 1, durationSeconds: 320, status: null },
    ],
    albums: [],
  };
}

const MOVIE_REF: DetailRef = { provider: 'seerr', kind: 'movie', id: '603' };
const TV_REF: DetailRef = { provider: 'seerr', kind: 'tv', id: '95396' };
const ALBUM_REF: DetailRef = { provider: 'trackseerr', kind: 'album', id: 'deezer:album:1' };
const BOOK_REF = discoverBookRef({
  id: 'OL1W',
  title: 'Dune',
  authors: ['Frank Herbert'],
  year: 1965,
  coverUrl: null,
  description: null,
  rating: null,
  isbn: null,
  seriesName: null,
  seriesPosition: null,
  provider: 'openlibrary',
  genres: [],
});

/** Two taps on a cancel control that is already on screen; nothing is sent after the first. */
async function twoTap(user: UserEvent, cancel: HTMLElement, calls: readonly FetchCall[]) {
  await user.click(cancel);
  expect(deletes(calls)).toHaveLength(0);
  await user.click(armed());
}

async function dialogButton(name: string | RegExp): Promise<HTMLElement> {
  return within(await screen.findByRole('dialog')).findByRole('button', { name });
}

/** A request control, whether it is the split button's main key or an entry in its menu. */
async function requestControl(user: UserEvent, name: string): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog');
  // Book request keys move between the row and its menu until the window's library lookup answers.
  await waitFor(() =>
    expect(within(dialog).queryByRole('button', { name: 'Checking library…' })).toBeNull(),
  );
  let found: HTMLElement | null = null;
  await waitFor(() => {
    found =
      within(dialog).queryByRole('button', { name }) ??
      screen.queryByRole('menuitem', { name }) ??
      within(dialog).queryByRole('button', { name: 'More request options' });
    expect(found).not.toBeNull();
  });
  const control = found as unknown as HTMLElement;
  if (control.getAttribute('aria-label') !== 'More request options') return control;
  await user.click(control);
  return screen.findByRole('menuitem', { name });
}

describe('cancel contract: title windows opened from a Requests row', () => {
  interface ViewCase {
    readonly name: string;
    readonly rowTitle: string;
    readonly path: string;
    readonly data: (cap: Cap) => Data;
    readonly detailRoute?: string;
    readonly detail?: (cancelled: boolean) => Record<string, unknown>;
    /** The control the window shows again once the request is gone; null when the window closes. */
    /** `undefined`: the window has no request button of its own (artists). */
    readonly requestAgain: string | null | undefined;
  }

  const VIEW_CASES: readonly ViewCase[] = [
    {
      name: 'seerr movie',
      rowTitle: 'The Matrix',
      path: '/api/requests/item/seerr/seerr%3A11',
      data: (cap) => ({ media: [media({ requestedByViewer: true, ...cap })] }),
      detailRoute: 'GET /api/requests/media/detail/movie/603',
      detail: (cancelled) => seerrDetail({ status: cancelled ? 'unknown' : 'pending' }),
      requestAgain: 'Request movie',
    },
    {
      name: 'ebook',
      rowTitle: 'Dune',
      path: '/api/requests/item/books/book%3A5',
      data: (cap) => ({ books: [book({ requestedByViewer: true, ...cap })] }),
      requestAgain: 'Request eBook',
    },
    {
      name: 'audiobook',
      rowTitle: 'Emma',
      path: '/api/requests/item/books/book%3A6',
      data: (cap) => ({
        books: [book({ id: 6, kind: 'audiobook', title: 'Emma', requestedByViewer: true, ...cap })],
      }),
      requestAgain: 'Request audiobook',
    },
    {
      name: 'music album',
      rowTitle: 'Discovery',
      path: '/api/requests/item/trackseerr/music%3Am1',
      data: (cap) => ({
        music: [
          music({ itemType: 'album', title: 'Discovery', foreignId: 'deezer:album:1', ...cap }),
        ],
      }),
      detailRoute: 'GET /api/requests/music/detail/album/deezer%3Aalbum%3A1',
      detail: (cancelled) => albumDetail(cancelled ? null : 'requested'),
      requestAgain: 'Request album Discovery',
    },
    {
      name: 'music artist',
      rowTitle: 'Justice',
      path: '/api/requests/item/trackseerr/music%3Am1',
      data: (cap) => ({
        music: [
          music({
            itemType: 'artist',
            title: 'Justice',
            artist: '',
            foreignId: 'deezer:artist:27',
            ...cap,
          }),
        ],
      }),
      detailRoute: 'GET /api/requests/music/detail/artist/deezer%3Aartist%3A27',
      detail: () => ({
        ...albumDetail(null),
        kind: 'artist',
        id: 'deezer:artist:27',
        title: 'Justice',
        tracks: [],
      }),
      requestAgain: undefined,
    },
    {
      name: 'music track',
      rowTitle: 'Voyager',
      path: '/api/requests/item/trackseerr/music%3Am1',
      data: (cap) => ({ music: [music(cap)] }),
      requestAgain: null,
    },
  ];

  async function openFromRow(c: ViewCase, cap: Cap) {
    const state = { cancelled: false };
    const list = listRoutes(c.data(cap));
    const after = listRoutes({});
    const routes: FetchRoutes = {};
    for (const key of Object.keys(list)) {
      const before = list[key] as () => unknown;
      const emptied = after[key] as () => unknown;
      routes[key] = () => (state.cancelled ? emptied() : before());
    }
    if (c.detailRoute && c.detail) {
      const detail = c.detail;
      routes[c.detailRoute] = () => detail(state.cancelled);
    }
    routes[`DELETE ${c.path}`] = () => {
      state.cancelled = true;
      return { ok: true };
    };
    const { calls } = stubFetch(routes);
    const { user } = renderRequests();
    await screen.findByText(c.rowTitle);
    await user.click(within(row(c.rowTitle)).getByRole('button', { name: /^View / }));
    return { calls, user };
  }

  it.each(VIEW_CASES)('$name: View title offers a two-tap cancel', async (c) => {
    const { calls, user } = await openFromRow(c, {
      canCancel: true,
      cancelRemovesRecordOnly: false,
    });
    const cancel = await findCancel(user, c.rowTitle);
    expect(cancel).not.toBeNull();
    await twoTap(user, cancel as HTMLElement, calls);

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, c.path);
    if (c.requestAgain === null) {
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    } else if (c.requestAgain === undefined) {
      expect(await findCancel(user, c.rowTitle)).toBeNull();
    } else {
      const name = c.requestAgain;
      expect(await requestControl(user, name)).toBeTruthy();
      expect(
        within(screen.getByRole('dialog')).queryByRole('button', { name: 'Cancel request' }),
      ).toBeNull();
    }
    // The row behind the window is gone too.
    await waitFor(() => expect(document.querySelector('li[data-request-key]')).toBeNull());
  });

  it.each(VIEW_CASES)('$name: View title has no cancel when canCancel is false', async (c) => {
    const { user } = await openFromRow(c, { canCancel: false, cancelRemovesRecordOnly: false });
    expect(await findCancel(user, c.rowTitle)).toBeNull();
  });

  it('a music row without a catalogue id offers no View title', async () => {
    stubFetch(listRoutes({ music: [music({ itemType: 'album', title: 'Homework' })] }));
    renderRequests();
    await screen.findByText('Homework');
    expect(within(row('Homework')).queryByRole('button', { name: /^View / })).toBeNull();
  });
});

describe('cancel contract: right after requesting', () => {
  interface PostCase {
    readonly name: string;
    readonly ref: DetailRef;
    readonly title: string;
    readonly detailRoute?: string;
    readonly detail?: Record<string, unknown>;
    readonly requestButton: string;
    readonly postRoute: string;
    readonly response: (status: string) => unknown;
    readonly path: string;
  }

  const bookResponse = (kind: 'ebook' | 'audiobook', status: string) => ({
    request: book({
      id: 42,
      kind,
      status: status === 'pending' ? 'pending' : 'approved',
      canCancel: status === 'pending',
    }),
  });

  const POST_CASES: readonly PostCase[] = [
    {
      name: 'seerr movie',
      ref: MOVIE_REF,
      title: 'The Matrix',
      detailRoute: 'GET /api/requests/media/detail/movie/603',
      detail: seerrDetail(),
      requestButton: 'Request movie',
      postRoute: 'POST /api/requests/media',
      response: (status) => ({ ok: true, requestId: 42, status, canCancel: status === 'pending' }),
      path: '/api/requests/item/seerr/seerr%3A42',
    },
    {
      name: 'ebook',
      ref: BOOK_REF,
      title: 'Dune',
      requestButton: 'Request eBook',
      postRoute: 'POST /api/requests/books',
      response: (status) => bookResponse('ebook', status),
      path: '/api/requests/item/books/book%3A42',
    },
    {
      name: 'audiobook',
      ref: BOOK_REF,
      title: 'Dune',
      requestButton: 'Request audiobook',
      postRoute: 'POST /api/requests/books',
      response: (status) => bookResponse('audiobook', status),
      path: '/api/requests/item/books/book%3A42',
    },
    {
      name: 'music album',
      ref: ALBUM_REF,
      title: 'Discovery',
      detailRoute: 'GET /api/requests/music/detail/album/deezer%3Aalbum%3A1',
      detail: albumDetail(null),
      requestButton: 'Request album Discovery',
      postRoute: 'POST /api/requests/music',
      response: (status) => ({ ok: true, requestId: 'r42', status, canCancel: status === 'pending' }),
      path: '/api/requests/item/trackseerr/music%3Ar42',
    },
    {
      name: 'music track',
      ref: ALBUM_REF,
      title: 'Discovery',
      detailRoute: 'GET /api/requests/music/detail/album/deezer%3Aalbum%3A1',
      detail: albumDetail(null),
      requestButton: 'Request track One More Time',
      postRoute: 'POST /api/requests/music',
      response: (status) => ({ ok: true, requestId: 'r43', status, canCancel: status === 'pending' }),
      path: '/api/requests/item/trackseerr/music%3Ar43',
    },
  ];

  async function requestFrom(c: PostCase, status: string) {
    const { calls } = stubFetch({
      ...(c.detailRoute ? { [c.detailRoute]: c.detail } : {}),
      [c.postRoute]: c.response(status),
      [`DELETE ${c.path}`]: { ok: true },
    });
    const { user } = renderWindow(c.ref);
    await user.click(await requestControl(user, c.requestButton));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(await screen.findByText(/request submitted|^Requested "/i)).toBeTruthy();
    return { calls, user };
  }

  async function cancelControl(c: PostCase, user: UserEvent): Promise<HTMLElement | null> {
    if (c.name !== 'music track') return findCancel(user, c.title);
    return screen.queryByRole('button', { name: 'Cancel request for track One More Time' });
  }

  it.each(POST_CASES)('$name: a pending answer offers cancel, then request again', async (c) => {
    const { calls, user } = await requestFrom(c, 'pending');
    const cancel = await cancelControl(c, user);
    expect(cancel).not.toBeNull();
    await twoTap(user, cancel as HTMLElement, calls);

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, c.path);
    const again = await requestControl(user, c.requestButton);
    expect((again as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: /^Cancel request/ })).toBeNull();
  });

  it.each(POST_CASES)('$name: an auto-approved answer offers no cancel', async (c) => {
    const { user } = await requestFrom(c, 'processing');
    expect(await cancelControl(c, user)).toBeNull();
  });

  const SERVER_FLAG_CASES = POST_CASES.filter((c) => c.postRoute !== 'POST /api/requests/books');

  it.each(SERVER_FLAG_CASES)(
    '$name: a pending answer the server will not cancel offers no cancel',
    async (c) => {
      const refused = {
        ...c,
        response: (status: string) => ({
          ...(c.response(status) as Record<string, unknown>),
          canCancel: false,
        }),
      };
      const { user } = await requestFrom(refused, 'pending');
      expect(await cancelControl(refused, user)).toBeNull();
    },
  );

  it.each(SERVER_FLAG_CASES)(
    '$name: an approved answer the server will cancel offers it, with the record-only note',
    async (c) => {
      const allowed = {
        ...c,
        response: (status: string) => ({
          ...(c.response(status) as Record<string, unknown>),
          canCancel: true,
          cancelRemovesRecordOnly: true,
        }),
      };
      const { calls, user } = await requestFrom(allowed, 'processing');
      const cancel = await cancelControl(allowed, user);
      expect(cancel).not.toBeNull();
      expect(cancel?.getAttribute('title')).toBe(NOTE);
      await twoTap(user, cancel as HTMLElement, calls);
      expect(await screen.findByText('Request removed.')).toBeTruthy();
      expectOneDelete(calls, c.path);
    },
  );

  it('seerr tv: cancel sits beside Request… for the seasons still unrequested', async () => {
    const path = '/api/requests/item/seerr/seerr%3A42';
    const { calls } = stubFetch({
      'GET /api/requests/media/detail/tv/95396': seerrDetail({
        id: 95396,
        mediaType: 'tv',
        title: 'Severance',
        seasons: [season(1, 'unknown'), season(2, 'unknown')],
      }),
      'POST /api/requests/media': { ok: true, requestId: 42, status: 'pending', canCancel: true },
      [`DELETE ${path}`]: { ok: true },
    });
    const { user } = renderWindow(TV_REF);
    await user.click(await dialogButton('Request…'));
    const picker = await screen.findByRole('region', { name: 'Choose seasons' });
    await user.click(within(picker).getByRole('checkbox', { name: /Season 2/ }));
    await user.click(within(picker).getByRole('button', { name: /Request 1 season/ }));
    await screen.findByText('Request submitted.');

    expect(await dialogButton('Request…')).toBeTruthy();
    const cancel = await findCancel(user, 'Severance');
    expect(cancel).not.toBeNull();
    await twoTap(user, cancel as HTMLElement, calls);
    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, path);
  });

  it('both book formats requested: each has its own cancel', async () => {
    let posts = 0;
    const { calls } = stubFetch({
      'POST /api/requests/books': () => {
        posts += 1;
        return {
          request: book({
            id: 40 + posts,
            kind: posts === 1 ? 'ebook' : 'audiobook',
            canCancel: true,
          }),
        };
      },
      'DELETE /api/requests/item/books/book%3A42': { ok: true },
    });
    const { user } = renderWindow(BOOK_REF);
    await user.click(await dialogButton('Request eBook'));
    await screen.findByText('eBook request submitted.');
    await user.click(await dialogButton('More request options'));
    await user.click(await screen.findByRole('menuitem', { name: 'Request audiobook' }));
    await screen.findByText('Audiobook request submitted.');

    await user.click(await dialogButton('More request options'));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Cancel eBook request' })).toBeTruthy();
    await twoTap(
      user,
      within(menu).getByRole('menuitem', { name: 'Cancel audiobook request' }),
      calls,
    );
    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, '/api/requests/item/books/book%3A42');
  });

  it('a refused cancel reports the error and keeps the control usable', async () => {
    const c = POST_CASES[0] as PostCase;
    stubFetch({
      [c.detailRoute as string]: c.detail,
      [c.postRoute]: c.response('pending'),
      [`DELETE ${c.path}`]: () => errorResponse(403, 'Not allowed to remove this request'),
    });
    const { user } = renderWindow(c.ref);
    await user.click(await dialogButton(c.requestButton));
    await screen.findByText('Request submitted.');
    const cancel = await findCancel(user, c.title);
    await user.click(cancel as HTMLElement);
    await user.click(armed());
    expect(await screen.findByText('Not allowed to remove this request')).toBeTruthy();
    const usable =
      screen.queryByRole('menuitem', { name: 'Cancel request' }) ??
      (await findCancel(user, c.title));
    expect(usable).not.toBeNull();
  });

  it.each(['X', 'browser Back'] as const)(
    'after cancelling, %s returns to the previous window',
    async (how) => {
      const c = POST_CASES[0] as PostCase;
      const { calls } = stubFetch({
        'GET /api/requests/media/detail/movie/604': seerrDetail({
          id: 604,
          title: 'Reloaded',
          recommendations: [
            {
              id: 603,
              mediaType: 'movie',
              title: 'The Matrix',
              overview: '',
              posterUrl: null,
              releaseDate: null,
              voteAverage: null,
              status: 'unknown',
              status4k: 'unknown',
            },
          ],
        }),
        [c.detailRoute as string]: c.detail,
        [c.postRoute]: c.response('pending'),
        [`DELETE ${c.path}`]: { ok: true },
      });
      const { user } = renderWindow({ provider: 'seerr', kind: 'movie', id: '604' });
      await screen.findByRole('heading', { name: 'Reloaded', level: 4 });
      await user.click(screen.getByRole('button', { name: /The Matrix/ }));
      await screen.findByRole('heading', { name: 'The Matrix', level: 4 });

      const top = (): HTMLElement => screen.getAllByRole('dialog').at(-1) as HTMLElement;
      await user.click(within(top()).getByRole('button', { name: 'Request movie' }));
      await screen.findByText('Request submitted.');
      await user.click(within(top()).getByRole('button', { name: 'More request options' }));
      await twoTap(
        user,
        within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Cancel request' }),
        calls,
      );
      await screen.findByText('Request cancelled.');

      if (how === 'X') {
        await user.click(within(top()).getByRole('button', { name: 'Close media details' }));
      } else {
        await act(async () => {
          const popped = new Promise<void>((resolve) => {
            window.addEventListener('popstate', () => resolve(), { once: true });
          });
          window.history.back();
          await popped;
        });
      }
      await waitFor(() =>
        expect(screen.queryByRole('heading', { name: 'The Matrix', level: 4 })).toBeNull(),
      );
      expect(screen.getByRole('heading', { name: 'Reloaded', level: 4 })).toBeTruthy();
    },
  );
});

describe('cancel contract: missing format requested from a library window', () => {
  const owned = {
    title: 'Dune',
    authors: ['Frank Herbert'],
    seriesName: null,
    seriesPosition: null,
  };
  const LIBRARY_CASES = [
    {
      name: 'ebook window',
      ref: bookRef({
        ...owned,
        id: 1,
        summary: '',
        categories: [],
        published: null,
        hasCover: false,
        formats: [],
        hasAudiobook: false,
      }),
      requestButton: 'Request audiobook',
      kind: 'audiobook' as const,
    },
    {
      name: 'audiobook window',
      ref: audiobookRef({
        ...owned,
        id: 'ab1',
        libraryId: 'lib1',
        genres: [],
        narrators: [],
        durationSeconds: 3600,
        publishedYear: '1965',
        coverUrl: '',
        downloadUrl: '',
        hasEbook: false,
      } as unknown as AudiobookItem),
      requestButton: 'Request ebook',
      kind: 'ebook' as const,
    },
  ];
  const path = '/api/requests/item/books/book%3A42';

  async function requestMissing(c: (typeof LIBRARY_CASES)[number], canCancel: boolean) {
    const { calls } = stubFetch({
      'POST /api/requests/books': { request: book({ id: 42, kind: c.kind, canCancel }) },
      [`DELETE ${path}`]: { ok: true },
    });
    const { user } = renderWindow(c.ref);
    await user.click(await requestControl(user, c.requestButton));
    await screen.findByText(/request submitted/i);
    return { calls, user };
  }

  it.each(LIBRARY_CASES)('$name: two-tap cancel, then request again', async (c) => {
    const { calls, user } = await requestMissing(c, true);
    const cancel = await findCancel(user, 'Dune');
    expect(cancel).not.toBeNull();
    await twoTap(user, cancel as HTMLElement, calls);
    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, path);
    const again = await requestControl(user, c.requestButton);
    expect((again as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(LIBRARY_CASES)('$name: no cancel when the new request cannot be cancelled', async (c) => {
    const { user } = await requestMissing(c, false);
    expect(await findCancel(user, 'Dune')).toBeNull();
  });
});

describe('cancel contract: season editing is for the requester only', () => {
  const tvRow = (requestedByViewer: boolean): Data => ({
    media: [
      media({
        id: 12,
        mediaType: 'tv',
        title: 'Breaking Bad',
        seasons: [1],
        requestedBy: requestedByViewer ? 'sam' : 'bob',
        requestedByViewer,
        canCancel: true,
      }),
    ],
  });

  it('an admin sees no Edit seasons on someone else\'s pending TV row', async () => {
    stubFetch(listRoutes(tvRow(false)));
    renderRequests({ isAdmin: true });
    await screen.findByText('Breaking Bad');
    expect(within(row('Breaking Bad')).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(within(row('Breaking Bad')).queryByRole('button', { name: 'Edit seasons' })).toBeNull();
  });

  it('the requester can open the season editor', async () => {
    stubFetch({
      ...listRoutes(tvRow(true)),
      'GET /api/requests/media/detail/tv/603': seerrDetail({ mediaType: 'tv', seasons: [] }),
    });
    const { user } = renderRequests();
    await screen.findByText('Breaking Bad');
    const edit = within(row('Breaking Bad')).getByRole('button', { name: 'Edit seasons' });
    await user.click(edit);
    await waitFor(() => expect(edit.getAttribute('aria-pressed')).toBe('true'));
  });

  it.each([true, false])(
    'title window opened from the row (requester: %s) follows the same rule',
    async (requestedByViewer) => {
      stubFetch({
        ...listRoutes(tvRow(requestedByViewer)),
        'GET /api/requests/media/detail/tv/603': seerrDetail({
          mediaType: 'tv',
          title: 'Breaking Bad',
          seasons: [season(1, 'pending')],
        }),
      });
      const { user } = renderRequests({ isAdmin: true });
      await screen.findByText('Breaking Bad');
      await user.click(within(row('Breaking Bad')).getByRole('button', { name: /^View / }));
      await screen.findByRole('heading', { name: 'Breaking Bad', level: 4 });
      const dialog = screen.getByRole('dialog');
      const more = within(dialog).queryByRole('button', { name: 'More request options' });
      if (more !== null) await user.click(more);
      const edit =
        screen.queryByRole('menuitem', { name: 'Edit seasons' }) ??
        within(dialog).queryByRole('button', { name: 'Edit seasons' });
      expect(edit !== null).toBe(requestedByViewer);
    },
  );
});

// --- Partial failure of a grouped cancel -------------------------------------------

function partialFailure(cancelled: number, skipped: number, failed: number): Response {
  return new Response(
    JSON.stringify({
      error: 'Some requests could not be cancelled.',
      code: 'partial_failure',
      cancelled,
      skipped,
      failed,
    }),
    { status: 502, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('cancel contract: partial failure', () => {
  const playlist = requestItem({
    id: 'music-group:7|playlist:p1',
    sourceId: 'trackseerr',
    domain: 'music',
    mediaType: 'track',
    title: 'Road trip',
    status: 'pending',
    canCancel: true,
    group: { id: 'playlist:p1', kind: 'playlist', label: 'Road trip', count: 3, availableCount: 0 },
  });

  it('a group window shows the counts and reloads itself and the view behind it', async () => {
    const path = itemPath(playlist);
    const members = 'GET /api/requests/music/playlists/p1/tracks';
    const { calls } = stubFetch({
      [`GET ${path}`]: playlist,
      [members]: { tracks: [], total: 0, missing: 0 },
      [`DELETE ${path}`]: () => partialFailure(2, 0, 1),
    });
    const { user, onChanged } = openItem(playlist);
    const memberLoads = (): number =>
      calls.filter((call) => call.path === '/api/requests/music/playlists/p1/tracks').length;

    const cancel = await findCancel(user, 'Road trip');
    await waitFor(() => expect(memberLoads()).toBe(1));
    await user.click(cancel as HTMLElement);
    expect(deletes(calls)).toHaveLength(0);
    await user.click(armed());

    expect(await screen.findByText('Cancelled 2, 1 failed')).toBeTruthy();
    expectOneDelete(calls, path);
    await waitFor(() => expect(memberLoads()).toBe(2));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  const YES = { canCancel: true, cancelRemovesRecordOnly: false };
  const GROUP = { id: 'g1', kind: 'playlist' as const, label: 'Road trip' };

  it('the group button reports how many were cancelled and how many failed', async () => {
    const { calls } = stubFetch({
      ...listRoutes({
        music: [
          music({ id: 't1', title: 'One', group: GROUP, ...YES }),
          music({ id: 't2', title: 'Two', group: GROUP, ...YES }),
        ],
      }),
      'DELETE /api/requests/music/requests/t1': { ok: true },
      'DELETE /api/requests/music/requests/t2': () => errorResponse(502, 'TrackSeerr is down'),
    });
    const { user } = renderRequests();
    await screen.findByText('Road trip');

    await user.click(screen.getByRole('button', { name: 'Cancel pending' }));
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Cancelled 1, 1 failed: TrackSeerr is down')).toBeTruthy();
    expect(deletes(calls)).toHaveLength(2);
  });

  it('a Requests row shows the counts and reloads the list', async () => {
    const path = '/api/requests/item/fakeflix/fake%3A9';
    let refreshes = 0;
    const fake: RequestUiAdapter = {
      id: 'fakeflix',
      domain: 'fake',
      label: 'Fakeflix',
      icon: Film,
      order: 40,
      useItems: ({ runCancel, csrfToken }) => ({
        items: useMemo(
          () => [
            {
              key: 'fake-9',
              adapterId: 'fakeflix',
              domain: 'fake',
              domainLabel: 'Fake',
              title: 'Imaginary',
              subtitle: 'Fakeflix',
              coverUrl: null,
              status: 'pending' as const,
              createdAt: '2026-04-01T00:00:00Z',
              sortTime: Date.parse('2026-04-01T00:00:00Z'),
              canCancel: true,
              cancelRemovesRecordOnly: false,
              onCancel: () =>
                runCancel('fake-9', () => cancelRequestItem('fakeflix', 'fake:9', csrfToken ?? '')),
              issueTarget: null,
              groupId: null,
              groupKind: null,
              groupLabel: null,
            },
          ],
          [runCancel, csrfToken],
        ),
        loading: false,
        loadingMore: false,
        error: null,
        loadMoreError: null,
        hasMore: false,
        configured: true,
        loadMore: async () => undefined,
        refresh: async () => {
          refreshes += 1;
        },
      }),
    };
    const { calls } = stubFetch({
      ...listRoutes({}),
      [`DELETE ${path}`]: () => partialFailure(2, 0, 1),
    });
    const { user } = renderRequests({ registry: createDefaultRequestUiRegistry().register(fake) });
    await screen.findByText('Imaginary');
    const before = refreshes;

    await user.click(within(row('Imaginary')).getByRole('button', { name: 'Cancel' }));
    await user.click(within(row('Imaginary')).getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Cancelled 2, 1 failed')).toBeTruthy();
    await waitFor(() => expect(refreshes).toBeGreaterThan(before));
    expectOneDelete(calls, path);
  });

  it("adds the server's own counts when a member of the group is itself a partial failure", async () => {
    const path = '/api/requests/item/fakeflix/fake%3A9';
    const fake: RequestUiAdapter = {
      id: 'fakeflix',
      domain: 'fake',
      label: 'Fakeflix',
      icon: Film,
      order: 40,
      useItems: ({ runCancel, csrfToken }) => ({
        items: useMemo(
          () => ['fake-9', 'fake-10'].map((key) => (
            {
              key,
              adapterId: 'fakeflix',
              domain: 'fake',
              domainLabel: 'Fake',
              title: 'Imaginary',
              subtitle: 'Fakeflix',
              coverUrl: null,
              status: 'pending' as const,
              createdAt: '2026-04-01T00:00:00Z',
              sortTime: Date.parse('2026-04-01T00:00:00Z'),
              canCancel: true,
              cancelRemovesRecordOnly: false,
              onCancel: () =>
                runCancel('fake-9', () => cancelRequestItem('fakeflix', 'fake:9', csrfToken ?? '')),
              cancelRequest: () =>
                key === 'fake-9'
                  ? cancelRequestItem('fakeflix', 'fake:9', csrfToken ?? '')
                  : Promise.resolve(),
              issueTarget: null,
              groupId: 'fg',
              groupKind: 'batch' as const,
              groupLabel: 'Fake batch',
            }
          )),
          [runCancel, csrfToken],
        ),
        loading: false,
        loadingMore: false,
        error: null,
        loadMoreError: null,
        hasMore: false,
        configured: true,
        loadMore: async () => undefined,
        refresh: async () => undefined,
      }),
    };
    stubFetch({ ...listRoutes({}), [`DELETE ${path}`]: () => partialFailure(2, 1, 1) });
    const { user } = renderRequests({ registry: createDefaultRequestUiRegistry().register(fake) });
    await screen.findByText('Fake batch');

    await user.click(screen.getByRole('button', { name: 'Cancel pending' }));
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    expect(
      await screen.findByText(
        'Cancelled 3, 1 failed, 1 not cancellable',
      ),
    ).toBeTruthy();
  });
});

// --- Discover and Search: the detail answer is the only source of the existing request -----

const VIEWER_FEATURES = new Set(['movies_tv', 'music', 'books', 'audiobooks']);

const HAIL_MARY: BookDiscoverItem = {
  id: 'ol-1',
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  year: 2021,
  coverUrl: null,
  description: null,
  rating: null,
  isbn: null,
  seriesName: null,
  seriesPosition: null,
  provider: 'openlibrary',
  genres: [],
};

const DISCOVERY_ALBUM: MusicDiscoveryItem = {
  id: 'deezer:album:1',
  itemType: 'album',
  title: 'Discovery',
  artist: 'Daft Punk',
  album: 'Discovery',
  coverUrl: null,
  releaseDate: null,
  status: null,
  requestStatus: null,
  albumDiscoveryId: 'deezer:album:1',
  artistDiscoveryId: null,
};

const MATRIX_ITEM = {
  id: 603,
  mediaType: 'movie',
  title: 'The Matrix',
  overview: OVERVIEW,
  releaseDate: '1999-03-31',
  posterUrl: null,
  voteAverage: null,
  status: 'unknown',
};

function viewer(over: Partial<ViewerRequest>): ViewerRequest {
  return {
    id: 'seerr:42',
    sourceId: 'seerr',
    status: 'pending',
    canCancel: true,
    cancelRemovesRecordOnly: false,
    requestedByViewer: true,
    ...over,
  };
}

interface ViewerCase {
  readonly name: string;
  readonly title: string;
  readonly request: ViewerRequest;
  readonly path: string;
  /** Catalogue rows the window's opener shows, reloaded after a cancel. */
  readonly rowRoute?: string;
  readonly query: string;
  readonly searchPath: string;
  readonly card: RegExp;
  readonly requestAgain: string;
  readonly requestedName: RegExp;
  readonly detailRoutes: (current: () => ViewerRequest | null) => FetchRoutes;
}

/** The window asks by catalogue id and by name, so requests made from a library copy are found. */
function bookDetailPath(externalId: string, title: string, author: string, kind: string): string {
  return `GET /api/requests/books/detail?${new URLSearchParams({ externalId, title, author, kind })}`;
}

const bookDetailRoutes =
  (kind: 'ebook' | 'audiobook') =>
  (current: () => ViewerRequest | null): FetchRoutes => ({
    [bookDetailPath('ol-1', HAIL_MARY.title, HAIL_MARY.authors[0]!, 'ebook')]: () => ({
      viewerRequest: kind === 'ebook' ? current() : null,
    }),
    [bookDetailPath('ol-1', HAIL_MARY.title, HAIL_MARY.authors[0]!, 'audiobook')]: () => ({
      viewerRequest: kind === 'audiobook' ? current() : null,
    }),
  });

const VIEWER_CASES: readonly ViewerCase[] = [
  {
    name: 'seerr movie',
    title: 'The Matrix',
    request: viewer({}),
    path: '/api/requests/item/seerr/seerr%3A42',
    rowRoute: '/api/requests/media/home',
    query: 'matrix',
    searchPath: '/api/requests/media',
    card: /^The Matrix/,
    requestAgain: 'Request movie',
    requestedName: /^Requested$/,
    detailRoutes: (current) => ({
      'GET /api/requests/media/detail/movie/603': () =>
        seerrDetail({ status: current() === null ? 'unknown' : 'pending', viewerRequest: current() }),
    }),
  },
  {
    name: 'fake extra source',
    title: 'The Matrix',
    request: viewer({ id: 'fake:9', sourceId: 'fakeflix' }),
    path: '/api/requests/item/fakeflix/fake%3A9',
    query: 'matrix',
    searchPath: '/api/requests/media',
    card: /^The Matrix/,
    requestAgain: 'Request movie',
    requestedName: /^Requested$/,
    detailRoutes: (current) => ({
      'GET /api/requests/media/detail/movie/603': () =>
        seerrDetail({ status: current() === null ? 'unknown' : 'pending', viewerRequest: current() }),
    }),
  },
  {
    name: 'music album',
    title: 'Discovery',
    request: viewer({ id: 'music:r1', sourceId: 'trackseerr' }),
    path: '/api/requests/item/trackseerr/music%3Ar1',
    rowRoute: '/api/requests/music/for-me',
    query: 'discovery',
    searchPath: '/api/requests/music/search',
    card: /^View album details for Discovery$/,
    requestAgain: 'Request album Discovery',
    requestedName: /^Requested$/,
    detailRoutes: (current) => ({
      'GET /api/requests/music/detail/album/deezer%3Aalbum%3A1': () => ({
        ...albumDetail(current() === null ? null : 'requested'),
        viewerRequest: current(),
      }),
    }),
  },
  {
    name: 'ebook',
    title: 'Project Hail Mary',
    request: viewer({ id: 'book:5', sourceId: 'books' }),
    path: '/api/requests/item/books/book%3A5',
    query: 'hail mary',
    searchPath: '/api/requests/books/search',
    card: /^Project Hail Mary/,
    requestAgain: 'Request eBook',
    requestedName: /^eBook Requested$/,
    detailRoutes: bookDetailRoutes('ebook'),
  },
  {
    name: 'audiobook',
    title: 'Project Hail Mary',
    request: viewer({ id: 'book:6', sourceId: 'books' }),
    path: '/api/requests/item/books/book%3A6',
    query: 'hail mary',
    searchPath: '/api/requests/books/search',
    card: /^Project Hail Mary/,
    requestAgain: 'Request audiobook',
    requestedName: /^Audiobook requested$/,
    detailRoutes: bookDetailRoutes('audiobook'),
  },
];

function discoverRoutes(): FetchRoutes {
  return {
    'GET /api/banners': { banners: [] },
    'GET /api/taste/sources': { sources: [] },
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/stats/footer': { stats: [] },
    'GET /api/requests/recent': { items: [] },
    'POST /api/library/formats': { results: {}, itemResults: [], itemMatches: [], indexedAt: {} },
    'GET /api/requests/media/home': {
      configured: true,
      rows: [{ key: 'trending', title: 'Trending', feed: 'trending', items: [MATRIX_ITEM] }],
    },
    'GET /api/requests/media': {
      configured: true,
      feed: 'trending',
      query: '',
      page: 1,
      totalPages: 1,
      results: [MATRIX_ITEM],
    },
    'GET /api/requests/music/for-me': {
      configured: true,
      rows: [{ key: 'for-you', title: 'Picked for you', kind: 'albums', items: [DISCOVERY_ALBUM] }],
      setup: null,
    },
    'GET /api/requests/music/search': {
      configured: true,
      query: 'discovery',
      albums: [DISCOVERY_ALBUM],
      artists: [],
      tracks: [],
    },
    'GET /api/requests/books/discover': {
      configured: true,
      provider: 'openlibrary',
      canRequest: true,
      rows: [{ key: 'trending', title: 'Trending books', items: [HAIL_MARY] }],
      audiobookRows: [],
    },
    'GET /api/requests/books/search': {
      query: 'hail mary',
      source: 'openlibrary',
      results: [
        {
          externalId: HAIL_MARY.id,
          title: HAIL_MARY.title,
          authors: HAIL_MARY.authors,
          publishYear: HAIL_MARY.year,
          isbn: null,
          coverUrl: null,
        },
      ],
    },
  };
}

type Entry = 'Discover' | 'Search';

async function openFrom(
  entry: Entry,
  c: ViewerCase,
  request: ViewerRequest | null,
  overrides: FetchRoutes = {},
) {
  const state: { request: ViewerRequest | null } = { request };
  const { calls } = stubFetch({
    ...discoverRoutes(),
    ...c.detailRoutes(() => state.request),
    [`DELETE ${c.path}`]: () => {
      state.request = null;
      return { ok: true };
    },
    ...overrides,
  });
  const { user } = renderWithProviders(
    <FeaturesProvider available={VIEWER_FEATURES}>
      <TitleActionsProvider {...providerProps('seerr', false)}>
        <DiscoverView
          active
          isAdmin={false}
          csrfToken={CSRF}
          userId={7}
          username="sam"
          availableFeatures={VIEWER_FEATURES}
          onNavigate={() => undefined}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
  if (entry === 'Search') {
    await user.type(screen.getByRole('searchbox'), c.query);
    await waitFor(() => expect(calls.some((call) => call.path === c.searchPath)).toBe(true));
    await waitFor(() => expect(screen.queryByLabelText('Searching media services')).toBeNull());
    await waitFor(() => expect(screen.queryByText('Trending books')).toBeNull());
  }
  const cards = await screen.findAllByRole('button', { name: c.card });
  await user.click(cards[0] as HTMLElement);
  const dialog = await screen.findByRole('dialog');
  // A book window's keys change when the library lookup answers, and a lookup can sit unseen in the
  // closed menu. Send it now and wait, unless the test holds it open on purpose.
  if (c.path.includes('/books/')) {
    await within(dialog).findByRole('button', { name: 'More request options' });
    if (!('POST /api/library/formats' in overrides)) {
      await act(() => libraryFormatsStore.flush());
      const key = libraryFormatKey(HAIL_MARY.title, HAIL_MARY.authors);
      await waitFor(() => expect(libraryFormatsStore.isPending(key)).toBe(false));
    }
  }
  return { calls, user };
}

const ENTRIES: readonly Entry[] = ['Discover', 'Search'];

describe.each(ENTRIES)('cancel contract: title window opened from %s', (entry) => {
  afterEach(async () => {
    cleanup();
    await libraryFormatsStore.flush();
  });

  it.each(VIEWER_CASES)('$name: two-tap cancel, then requestable again', async (c) => {
    const { calls, user } = await openFrom(entry, c, c.request);
    const dialog = screen.getByRole('dialog');
    // The cancel arrives with the detail answer; book windows ask for it after rendering.
    let cancel: HTMLElement | null = null;
    await waitFor(() => {
      cancel =
        within(dialog).queryByRole('button', { name: 'Cancel request' }) ??
        within(dialog).queryByRole('button', { name: 'More request options' });
      expect(cancel).not.toBeNull();
    });
    if ((cancel as unknown as HTMLElement).getAttribute('aria-label') === 'More request options') {
      await user.click(cancel as unknown as HTMLElement);
      cancel = await screen.findByRole('menuitem', { name: 'Cancel request' });
    }
    const rowLoads = (): number => calls.filter((call) => call.path === c.rowRoute).length;
    const before = rowLoads();
    await twoTap(user, cancel as HTMLElement, calls);

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, c.path);
    const again = await requestControl(user, c.requestAgain);
    expect((again as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull();
    if (c.rowRoute && entry === 'Discover') {
      await waitFor(() => expect(rowLoads()).toBeGreaterThan(before));
    }
  });

  it('ebook cancelled before the library lookup answers: menu closes, then requestable', async () => {
    const c = VIEWER_CASES.find((entryCase) => entryCase.name === 'ebook')!;
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    // A title no earlier test has looked up, so the session cache cannot answer for it.
    const unseen = { ...HAIL_MARY, title: `Artemis ${entry}` };
    let cancelled = false;
    const { calls, user } = await openFrom(entry, { ...c, card: /^Artemis/ }, c.request, {
      'GET /api/requests/books/discover': {
        configured: true,
        provider: 'openlibrary',
        canRequest: true,
        rows: [{ key: 'trending', title: 'Trending books', items: [unseen] }],
        audiobookRows: [],
      },
      [bookDetailPath('ol-1', unseen.title, unseen.authors[0]!, 'ebook')]: () => ({
        viewerRequest: cancelled ? null : c.request,
      }),
      [bookDetailPath('ol-1', unseen.title, unseen.authors[0]!, 'audiobook')]: {
        viewerRequest: null,
      },
      [`DELETE ${c.path}`]: () => {
        cancelled = true;
        return { ok: true };
      },
      'GET /api/requests/books/search': {
        query: 'hail mary',
        source: 'openlibrary',
        results: [
          {
            externalId: unseen.id,
            title: unseen.title,
            authors: unseen.authors,
            publishYear: unseen.year,
            isbn: null,
            coverUrl: null,
          },
        ],
      },
      'POST /api/library/formats': async () => {
        await held;
        return { results: {}, itemResults: [], itemMatches: [], indexedAt: {} };
      },
    });
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'More request options' }));
    await twoTap(user, await screen.findByRole('menuitem', { name: 'Cancel request' }), calls);

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, c.path);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(within(dialog).getByRole('button', { name: 'Checking library…' })).toBeTruthy();

    await act(async () => answer());
    const again = await within(dialog).findByRole('button', { name: 'Request eBook' });
    expect((again as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(VIEWER_CASES)('$name: viewerRequest null offers no cancel', async (c) => {
    const { calls, user } = await openFrom(entry, c, null);
    await waitFor(() => expect(calls.some((call) => call.path.includes('/detail'))).toBe(true));
    expect(await findCancel(user, c.title)).toBeNull();
    // Both formats stay requestable, whether as the main key or in its menu.
    expect(await requestControl(user, c.requestAgain)).toBeTruthy();
  });

  it.each(VIEWER_CASES)('$name: canCancel false reads Requested without cancel', async (c) => {
    const { user } = await openFrom(entry, c, { ...c.request, canCancel: false });
    const dialog = screen.getByRole('dialog');
    // The other book format stays the main key, so a requested audiobook sits in its menu.
    await waitFor(() => {
      const found =
        within(dialog).queryByRole('button', { name: c.requestedName }) ??
        within(dialog).queryByRole('button', { name: 'More request options' });
      expect(found).not.toBeNull();
    });
    if (within(dialog).queryByRole('button', { name: c.requestedName }) === null) {
      await user.click(within(dialog).getByRole('button', { name: 'More request options' }));
      expect(await screen.findByRole('menuitem', { name: c.requestedName })).toBeTruthy();
      expect(screen.queryByRole('menuitem', { name: /cancel/i })).toBeNull();
    }
    expect(within(dialog).queryByRole('button', { name: /cancel request/i })).toBeNull();
  });
});

describe('cancel contract: viewerRequest precedence and failures', () => {
  it('an opener-supplied request wins over the detail answer', async () => {
    stubFetch({
      'GET /api/requests/media/detail/movie/603': seerrDetail({
        status: 'pending',
        viewerRequest: viewer({}),
      }),
    });
    const { user } = renderWindow(MOVIE_REF, {
      extras: { existingRequest: requestItem({ status: 'pending', canCancel: false }) },
    });
    await screen.findByText(OVERVIEW);
    expect(await findCancel(user, 'The Matrix')).toBeNull();
  });

  it('a book window opened with a request only asks about the other format', async () => {
    const { calls } = stubFetch({});
    renderWindow(BOOK_REF, {
      extras: {
        existingRequest: requestItem({
          id: 'book:5',
          sourceId: 'books',
          domain: 'books',
          mediaType: 'book',
          title: 'Dune',
          status: 'pending',
          book: { kind: 'ebook', externalId: 'OL1W', authors: ['Frank Herbert'] },
        } as unknown as Partial<RecentRequestItem>),
      },
    });
    await screen.findByRole('dialog');
    await waitFor(() => {
      const asked = calls.filter((call) => call.path === '/api/requests/books/detail');
      expect(asked.map((call) => new URL(call.url, 'http://x').searchParams.get('kind'))).toEqual([
        'audiobook',
      ]);
    });
  });

  it('a failed book lookup leaves an ordinary request window with no error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    stubFetch({
      'GET /api/requests/books/detail': () => errorResponse(502, 'Lookup exploded'),
      'POST /api/library/formats': { results: {}, itemResults: [], itemMatches: [], indexedAt: {} },
    });
    const { user } = renderWindow(BOOK_REF);
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    expect(await findCancel(user, 'Dune')).toBeNull();
    expect(screen.queryByText('Lookup exploded')).toBeNull();
    expect((await dialogButton('Request eBook') as HTMLButtonElement).disabled).toBe(false);
    warn.mockRestore();
  });

  it('a book already requested (409) picks up the cancel from the lookup', async () => {
    let known: ViewerRequest | null = null;
    stubFetch({
      [bookDetailPath('OL1W', 'Dune', 'Frank Herbert', 'ebook')]: () => ({ viewerRequest: known }),
      [bookDetailPath('OL1W', 'Dune', 'Frank Herbert', 'audiobook')]: { viewerRequest: null },
      'POST /api/requests/books': () => {
        known = viewer({ id: 'book:5', sourceId: 'books' });
        return new Response(JSON.stringify({ error: 'Already requested', code: 'already_requested' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const { user } = renderWindow(BOOK_REF);
    await user.click(await dialogButton('Request eBook'));
    await screen.findByText('Already requested');
    await waitFor(async () => expect(await findCancel(user, 'Dune')).not.toBeNull());
  });

  it('artist window: a discography album just requested can be cancelled and requested again', async () => {
    const path = '/api/requests/item/trackseerr/music%3Ar7';
    let profileAsked = false;
    const { calls } = stubFetch({
      'GET /api/requests/music/artist-profile': () => {
        profileAsked = true;
        return errorResponse(502, 'No profile');
      },
      'GET /api/requests/music/detail/artist/deezer%3Aartist%3A27': {
        ...albumDetail(null),
        kind: 'artist',
        id: 'deezer:artist:27',
        title: 'Justice',
        tracks: [],
        albums: [DISCOVERY_ALBUM],
      },
      'POST /api/requests/music': { ok: true, requestId: 'r7', status: 'pending', canCancel: true },
      [`DELETE ${path}`]: { ok: true },
    });
    const { user } = renderWindow({
      provider: 'trackseerr',
      kind: 'artist',
      id: 'deezer:artist:27',
    });
    // The plain discography shows once the profile lookup has failed.
    await waitFor(() => {
      expect(profileAsked).toBe(true);
      expect(screen.queryByText('Loading artist profile…')).toBeNull();
    });
    await user.click(await screen.findByRole('button', { name: 'Request album Discovery' }));
    const cancel = await screen.findByRole('button', { name: 'Cancel request for album Discovery' });
    await twoTap(user, cancel, calls);

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    expectOneDelete(calls, path);
    expect(await screen.findByRole('button', { name: 'Request album Discovery' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Cancel request/ })).toBeNull();
  });
});
