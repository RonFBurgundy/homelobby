import { clickRecentRequestCard } from './recentCardClick';
import { isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MusicPlaylistTrack, RecentRequestItem } from '@homelobby/shared';
import {
  DetailHost,
  createDefaultDetailRegistry,
  refFromRecentRequest,
  requestGroupRef,
  requestTrackRef,
  type DetailContext,
  type DetailHostState,
  type DefaultDetailDeps,
} from '../../detail';
import {
  findRequestSource,
  type RequestDetailSource,
  type RequestMemberList,
} from '../../detail/requestSources';
import { trackseerrPlaylistId, trackseerrPlaylistSource } from '../../detail/trackseerrPlaylistSource';
import {
  consumeMyRequestsFocus,
  consumeRequestsFocus,
  peekRequestsFocus,
  requestsFocusForRecentRequest,
  rowKeyForRecentRequest,
  setRequestsFocus,
} from '../../navigation/requestsFocus';
import { createDefaultDiscoverRegistry } from '../../discover/registry';
import { RequestListRow } from '../views/MyRequestsView';
import { RecentRequestCard } from '../views/RecentRequestCard';
import { RequestDetailView } from '../views/requests/RequestDetailModal';
import { SeerrRequestsPanel } from '../views/requests/SeerrRequestsPanel';
import type { DiscoverFilterContext } from '../../discover/registryTypes';

const playlistGroup: RecentRequestItem = {
  id: 'music-group:u1|playlist:p1',
  sourceId: 'trackseerr',
  domain: 'music',
  mediaType: 'track',
  externalId: 'playlist:p1',
  title: 'Cottagecore Mix',
  subtitle: '3 tracks',
  imageUrl: null,
  status: 'processing',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-12-15T03:00:00.000Z',
  group: { id: 'playlist:p1', kind: 'playlist', label: 'Cottagecore Mix', count: 3, availableCount: 1 },
  book: null,
};

const trackItem: RecentRequestItem = {
  ...playlistGroup,
  id: 'music:t1',
  externalId: 't1',
  title: 'Lone Song',
  subtitle: 'Some Artist',
  status: 'pending',
  group: null,
};

const fakeGroup: RecentRequestItem = {
  id: 'fakeflix-group:1',
  domain: 'fakeflix',
  sourceId: 'fakeflix',
  mediaType: 'season-pack',
  externalId: 'pack:9',
  title: 'Fake Season Pack',
  subtitle: '4 episodes',
  imageUrl: null,
  status: 'available',
  requestedBy: null,
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-12-15T03:00:00.000Z',
  group: { id: 'pack:9', kind: 'season-pack', label: 'Fake Season Pack', count: 4, availableCount: 4 },
  book: null,
};

const fakeList: RequestMemberList = {
  summary: '1 of 2 ready',
  members: [
    { key: 'e1', title: 'Episode 1', subtitle: null, tone: 'success', label: 'Ready', requestable: false, request: null },
    {
      key: 'e2',
      title: 'Episode 2',
      subtitle: 'Pilot b-side',
      tone: 'off',
      label: 'Missing',
      requestable: true,
      request: async () => ({ status: 'requested' }),
    },
  ],
};

const fakeSource: RequestDetailSource = {
  id: 'fakeflix-pack',
  focusLabel: 'Open pack',
  canHandle: (item) => item.domain === 'fakeflix' && item.group?.kind === 'season-pack',
  loadMembers: async () => fakeList,
  focusFor: (item) => ({ domain: 'fakeflix', section: 'packs', itemId: item.group?.id ?? '' }),
};

function hostState(ref: ReturnType<typeof requestGroupRef>): DetailHostState {
  const entry = { ref, extras: {} };
  return {
    current: entry,
    stack: [entry],
    openDetail: vi.fn(),
    closeDetail: vi.fn(),
    closeAll: vi.fn(),
    replaceDetail: vi.fn(),
  };
}

function renderRef(
  ref: ReturnType<typeof requestGroupRef>,
  deps?: Partial<DefaultDetailDeps>,
): string {
  const registry = createDefaultDetailRegistry({
    onChanged: vi.fn(),
    requestMusicItem: async () => undefined,
    requestCustomMusic: async () => false,
    musicRequestingId: null,
    bookDiscoverCanRequest: true,
    hasEbookTitle: () => false,
    hasAudiobookTitle: () => false,
    isEbookLookupPending: () => false,
    isAudiobookLookupPending: () => false,
    ensureFormatLookup: vi.fn(),
    onOpenLibrary: vi.fn(),
    ...deps,
  });
  return renderToStaticMarkup(
    <DetailHost registry={registry} state={hostState(ref)} csrfToken="csrf" isAdmin={false} onNavigate={vi.fn()} />,
  );
}

afterEach(() => {
  consumeMyRequestsFocus();
  consumeRequestsFocus('music');
  consumeRequestsFocus('fakeflix');
  vi.unstubAllGlobals();
});

describe('request refs', () => {
  it('groups and single tracks get a request ref; albums keep the music ref', () => {
    expect(refFromRecentRequest(playlistGroup)).toEqual(requestGroupRef(playlistGroup));
    expect(refFromRecentRequest(trackItem)).toEqual(requestTrackRef(trackItem));
    expect(requestGroupRef(playlistGroup)).toMatchObject({ provider: 'requests', kind: 'group' });
    expect(refFromRecentRequest({ ...trackItem, mediaType: 'album', externalId: 'al1' })).toMatchObject({
      provider: 'trackseerr',
      kind: 'album',
    });
  });

  it('default registry only opens request refs whose seed is a request item', () => {
    const registry = createDefaultDetailRegistry();
    expect(registry.resolve(requestGroupRef(playlistGroup))?.id).toBe('requests');
    expect(registry.resolve(requestTrackRef(trackItem))?.id).toBe('requests');
    expect(registry.resolve({ provider: 'requests', kind: 'group', id: 'x', seed: { nope: 1 } })).toBeUndefined();
  });
});

describe('request detail modal', () => {
  it('renders a playlist group with art slot, kind, status and both navigation buttons', () => {
    const html = renderRef(requestGroupRef(playlistGroup));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Cottagecore Mix');
    expect(html).toContain('Playlist');
    expect(html).toContain('Processing');
    expect(html).toContain('1 of 3 available');
    expect(html).toContain('View request');
    expect(html).toContain('Open playlist');
  });

  it('shows a single track with its status and no Open playlist button', () => {
    const html = renderRef(requestTrackRef(trackItem));
    expect(html).toContain('Lone Song');
    expect(html).toContain('Pending');
    expect(html).toContain('View request');
    expect(html).not.toContain('Open playlist');
    expect(html).not.toContain('Loading items');
  });

  it('omits Open playlist for a group no adapter can tie to a playlist', () => {
    const batch: RecentRequestItem = {
      ...playlistGroup,
      group: { id: 'batch:7', kind: 'batch', label: null, count: 2, availableCount: 0 },
    };
    const html = renderRef(requestGroupRef(batch));
    expect(html).toContain('View request');
    expect(html).not.toContain('Open playlist');
  });

  it('a fake second integration opens the same modal through its own adapter', () => {
    const html = renderRef(requestGroupRef(fakeGroup), { requestSources: [fakeSource] });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Fake Season Pack');
    expect(html).toContain('>Batch<');
    expect(html).toContain('4 of 4 available');
    expect(html).toContain('Open pack');
    expect(html).toContain('View request');
    expect(findRequestSource([trackseerrPlaylistSource, fakeSource], fakeGroup)?.id).toBe('fakeflix-pack');
    expect(findRequestSource([trackseerrPlaylistSource, fakeSource], playlistGroup)?.id).toBe('trackseerr-playlist');
  });

  it('renders member chips and request buttons only for requestable members', () => {
    const html = renderToStaticMarkup(
      <RequestDetailView
        item={fakeGroup}
        list={fakeList}
        loading={false}
        error={null}
        feedback={null}
        requestingKey={null}
        canRequest
        focusLabel="Open pack"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
        onRequestMember={vi.fn()}
      />,
    );
    expect(html).toContain('1 of 2 ready');
    expect(html).toContain('Episode 1');
    expect(html).toContain('Ready');
    expect(html).toContain('Missing');
    expect(html.match(/>Request</g)?.length).toBe(1);
  });

  it('hides request buttons without a CSRF token and shows load errors', () => {
    const html = renderToStaticMarkup(
      <RequestDetailView
        item={fakeGroup}
        list={fakeList}
        loading={false}
        error={null}
        feedback={null}
        requestingKey={null}
        canRequest={false}
        focusLabel={null}
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={null}
        onRequestMember={vi.fn()}
      />,
    );
    expect(html).not.toContain('>Request<');
    const failed = renderToStaticMarkup(
      <RequestDetailView
        item={fakeGroup}
        list={null}
        loading={false}
        error="Unable to reach TrackSeerr"
        feedback={null}
        requestingKey={null}
        canRequest
        focusLabel={null}
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={null}
        onRequestMember={vi.fn()}
      />,
    );
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Unable to reach TrackSeerr');
  });

  it('View request carries requestId focus and navigates; Open playlist sets section focus then navigates', () => {
    const registry = createDefaultDetailRegistry();
    const provider = registry.resolve(requestGroupRef(playlistGroup));
    expect(provider).toBeDefined();
    const ctx: DetailContext = {
      onClose: vi.fn(),
      openDetail: vi.fn(),
      csrfToken: 'csrf',
      onNavigate: vi.fn(),
      isAdmin: false,
    };
    const node = provider?.render(requestGroupRef(playlistGroup), ctx);
    expect(isValidElement(node)).toBe(true);
    const props = (node as ReactElement<{
      onViewRequest: () => void;
      onOpenFocus: (source: RequestDetailSource) => void;
    }>).props;

    props.onViewRequest();
    expect(ctx.onClose).toHaveBeenCalledTimes(1);
    expect(ctx.onNavigate).toHaveBeenLastCalledWith('requests');
    expect(peekRequestsFocus()).toEqual({
      domain: 'music',
      itemId: 'group-playlist:p1',
      requestId: playlistGroup.id,
    });
    expect(consumeMyRequestsFocus()).toEqual({
      domain: 'music',
      itemId: 'group-playlist:p1',
      requestId: playlistGroup.id,
    });

    props.onOpenFocus(trackseerrPlaylistSource);
    expect(ctx.onClose).toHaveBeenCalledTimes(2);
    expect(ctx.onNavigate).toHaveBeenLastCalledWith('requests');
    expect(peekRequestsFocus()).toEqual({ domain: 'music', section: 'playlists', itemId: 'p1' });
    // Section focuses are never stolen by My Requests row focus consumer
    expect(consumeMyRequestsFocus()).toBeNull();
  });
});

describe('requests focus', () => {
  it('is only consumed by the domain it targets, and only once', () => {
    setRequestsFocus({ domain: 'fakeflix', section: 'packs', itemId: '9' });
    expect(consumeRequestsFocus('music')).toBeNull();
    expect(peekRequestsFocus()).toEqual({ domain: 'fakeflix', section: 'packs', itemId: '9' });
    expect(consumeRequestsFocus('fakeflix')).toEqual({ domain: 'fakeflix', section: 'packs', itemId: '9' });
    expect(consumeRequestsFocus('fakeflix')).toBeNull();
  });

  it('maps recent requests to My Requests row keys and highlights RequestListRow with amber outline', () => {
    expect(
      rowKeyForRecentRequest({
        ...trackItem,
        id: 'seerr:42',
        sourceId: 'seerr',
        domain: 'media',
        mediaType: 'movie',
        group: null,
      }),
    ).toBe('media-42');
    expect(
      rowKeyForRecentRequest({
        ...trackItem,
        id: 'book:7',
        sourceId: 'books',
        domain: 'books',
        mediaType: 'audiobook',
        group: null,
        book: { requestId: 7, kind: 'audiobook', authors: ['Author'], publishYear: 2020, isbn: null },
      }),
    ).toBe('books-7');
    expect(requestsFocusForRecentRequest(trackItem)).toEqual({
      domain: 'music',
      itemId: 'music-t1',
      requestId: 'music:t1',
    });
    expect(requestsFocusForRecentRequest(trackItem, 'all')).toEqual({
      domain: 'music',
      itemId: 'music-t1',
      requestId: 'music:t1',
      scope: 'all',
    });

    const rowHtml = renderToStaticMarkup(
      <RequestListRow
        item={{
          key: 'media-42',
          adapterId: 'seerr',
          domain: 'media',
          domainLabel: 'Movie',
          title: 'The Matrix',
          subtitle: '1999',
          coverUrl: null,
          status: 'pending',
          createdAt: '2026-01-01T00:00:00Z',
          sortTime: 1,
          canCancel: false,
          onCancel: async () => undefined,
          issueTarget: null,
          groupId: null,
          groupKind: null,
          groupLabel: null,
        }}
        canReport={false}
        cancelling={false}
        highlighted
      />,
    );
    expect(rowHtml).toContain('data-request-key="media-42"');
    expect(rowHtml).toContain('data-highlighted="true"');
    expect(rowHtml).toContain('ring-2 ring-amber border-amber');
  });
});

describe('TrackSeerr playlist adapter', () => {
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const track = (
    title: string,
    availability: MusicPlaylistTrack['availability'],
    requestState: MusicPlaylistTrack['requestState'],
    requestable: boolean,
  ): MusicPlaylistTrack => ({ title, artist: 'Artist', album: 'Album', position: null, availability, requestState, requestable });

  it('only recognises playlist:<id> groups', () => {
    expect(trackseerrPlaylistId(playlistGroup)).toBe('p1');
    expect(trackseerrPlaylistId({ ...playlistGroup, group: { ...playlistGroup.group!, id: 'playlist:' } })).toBeNull();
    expect(trackseerrPlaylistId({ ...playlistGroup, group: { ...playlistGroup.group!, id: 'album:1' } })).toBeNull();
    expect(trackseerrPlaylistId({ ...playlistGroup, group: null })).toBeNull();
    expect(trackseerrPlaylistSource.focusFor?.(playlistGroup)).toEqual({
      domain: 'music',
      section: 'playlists',
      itemId: 'p1',
    });
  });

  it('loads tracks with u2 per-track state and builds requestable members only for missing tracks', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      json(200, {
        playlistId: 'p1',
        tracks: [
          track('Have', 'available', null, false),
          track('Want', 'missing', 'not_requested', true),
          track('Asked', 'missing', 'requested', false),
        ],
        total: 3,
        missing: 2,
        synced: true,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const list = await trackseerrPlaylistSource.loadMembers(playlistGroup);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/requests/music/playlists/p1/tracks');
    expect(list.summary).toBe('1 of 3 in library · 2 missing');
    expect(list.members.map((m) => [m.title, m.label, m.requestable, m.request !== null])).toEqual([
      ['Have', 'In library', false, false],
      ['Want', 'Missing', true, true],
      ['Asked', 'Requested', false, false],
    ]);
  });

  it('requesting a member posts the track; a 409 asks the modal to refresh with the server message', async () => {
    const listBody = {
      playlistId: 'p1',
      tracks: [track('Want', 'missing', 'not_requested', true)],
      total: 1,
      missing: 1,
      synced: true,
    };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(json(200, listBody));
    vi.stubGlobal('fetch', fetchMock);
    const list = await trackseerrPlaylistSource.loadMembers(playlistGroup);
    const member = list.members[0];
    expect(member?.request).not.toBeNull();

    fetchMock.mockResolvedValueOnce(json(201, { ok: true, requestId: 'r1', status: 'pending' }));
    await expect(member?.request?.('csrf')).resolves.toEqual({ status: 'requested' });
    const post = fetchMock.mock.calls[1];
    expect(String(post?.[0])).toBe('/api/requests/music');
    expect(post?.[1]?.method).toBe('POST');

    fetchMock
      .mockResolvedValueOnce(json(409, { error: 'already available' }))
      .mockResolvedValueOnce(json(200, listBody));
    await expect(member?.request?.('csrf')).resolves.toEqual({
      status: 'refresh',
      message: 'already available',
    });
  });
});

describe('RecentRequestCard badge', () => {
  it('shows just the kind so it cannot run under the status LED', () => {
    const html = renderToStaticMarkup(
      <RecentRequestCard req={playlistGroup} onNavigate={vi.fn()} onOpen={vi.fn()} />,
    );
    expect(html).toContain('>Playlist<');
    expect(html).not.toContain('Playlist ·');
    expect(html).toContain('1 of 3 available');
    expect(html).toContain('min-w-0');
  });

  it('single track cards open the detail instead of navigating', () => {
    const onOpen = vi.fn();
    const onNavigate = vi.fn();
    const element: unknown = RecentRequestCard({ req: trackItem, onNavigate, onOpen });
    clickRecentRequestCard(element);
    expect(onOpen).toHaveBeenCalledWith(trackItem);
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('Discover Movies and TV recent row', () => {
  function filterCtx(): DiscoverFilterContext {
    return {
      active: false,
      isAdmin: false,
      csrfToken: null,
      userId: 1,
      reloadTick: 0,
      filter: 'movies',
      savedLayout: [],
      quickQuery: '',
      onNavigate: vi.fn(),
      setFilter: vi.fn(),
      openDetail: vi.fn(),
      closeDetail: vi.fn(),
      recentScopeFor: () => null,
      view: () => {
        throw new Error('unused');
      },
      focusedKey: null,
      registerRowRef: () => () => undefined,
      hasFilteredRecent: true,
      renderFilteredRecent: () => <div data-testid="recent-marker">RECENT-ROW-MARKER</div>,
      onboardingBanner: null,
      footer: null,
    };
  }

  it.each(['movies', 'tv'])('puts the recent row inside the %s scroll container', (id) => {
    const descriptor = createDefaultDiscoverRegistry().getFilter(id);
    expect(descriptor).toBeDefined();
    const html = renderToStaticMarkup(<>{descriptor?.render(filterCtx())}</>);
    const scrollStart = html.indexOf('overflow-y-auto');
    const marker = html.indexOf('RECENT-ROW-MARKER');
    expect(scrollStart).toBeGreaterThan(-1);
    expect(marker).toBeGreaterThan(scrollStart);
    // The old pinned wrapper sat outside the scroll area.
    expect(html).not.toContain('shrink-0 pb-3');
  });

  it('SeerrRequestsPanel renders leadingRows in its scroll area and nothing when absent', () => {
    const withRows = renderToStaticMarkup(
      <SeerrRequestsPanel
        active={false}
        csrfToken={null}
        userId={1}
        mediaType="movie"
        hideToolbar
        leadingRows={<p>LEADING-ROWS</p>}
      />,
    );
    expect(withRows.indexOf('LEADING-ROWS')).toBeGreaterThan(withRows.indexOf('overflow-y-auto'));
    const without = renderToStaticMarkup(
      <SeerrRequestsPanel active={false} csrfToken={null} userId={1} mediaType="movie" hideToolbar />,
    );
    expect(without).not.toContain('LEADING-ROWS');
  });
});
