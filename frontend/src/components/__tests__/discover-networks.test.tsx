import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowseEntityRow,
  CollectionPageView,
  CollectionUnavailableView,
  createCollectionPager,
  getBrowseSource,
  listBrowseSources,
  openBrowseEntity,
  registerBrowseSource,
  seerrNetworksSource,
  unregisterBrowseSource,
  type BrowseCollectionSource,
  type BrowseHost,
  type CollectionPagerState,
} from '../browse';
import { EntityLogoCard } from '../media';
import { installFakeWindow, type FakeWindow } from './fake-window';
import { HOME_ROUTE, applyLanding, formatRoute, goBackOrHome, initHistory, parseRoute } from '../../navigation';
import { resetLayersForTests } from '../../navigation/layers';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 404 ? 'Not Found' : 'OK',
    headers: { 'content-type': 'application/json' },
  });
}

const NETWORKS = [
  { id: 213, name: 'Netflix', logoUrl: '/img/netflix.png' },
  { id: 49, name: 'HBO', logoUrl: null },
];

function mediaItem(id: number): Record<string, unknown> {
  return {
    id,
    mediaType: 'tv',
    title: `Show ${id}`,
    overview: '',
    releaseDate: '2024-01-01',
    posterUrl: null,
    voteAverage: 7.5,
    status: 'unknown',
  };
}

const host: BrowseHost = { openDetail: vi.fn() };
const noRegister = (): void => undefined;

describe('Networks row (EntityLogoCard / BrowseEntityRow)', () => {
  it('renders one labelled card per network, with logo or large name fallback', () => {
    const html = renderToStaticMarkup(
      <BrowseEntityRow
        rowKey="browse_seerr-networks"
        title="Networks"
        entities={NETWORKS.map((n) => ({ id: String(n.id), name: n.name, logoUrl: n.logoUrl }))}
        isFocused={true}
        registerRowRef={noRegister}
        onOpenEntity={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Networks"');
    expect(html).toContain('aria-label="Netflix"');
    expect(html).toContain('aria-label="HBO"');
    expect(html).toContain('src="/img/netflix.png"');
    expect(html).toContain('object-contain');
    expect(html).toContain('aspect-[16/9]');
    expect(html).toContain('>HBO</span>');
    expect(html).not.toContain('>Netflix</span>');
    expect((html.match(/aspect-\[16\/9\]/g) ?? []).length).toBe(2);
  });

  it('uses the hover amber border like ArtCard', () => {
    const html = renderToStaticMarkup(
      <EntityLogoCard name="Netflix" logoUrl={null} onOpen={vi.fn()} />,
    );
    expect(html).toContain('hover:border-amber/45');
    expect(html).toContain('rounded-[4px]');
  });
});

describe('Seerr networks adapter', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/requests/media/networks') {
          return jsonResponse({ configured: true, networks: NETWORKS });
        }
        const match = /network\/(\d+)\?page=(\d+)/.exec(url);
        if (match) {
          if (match[1] !== '213') return jsonResponse({ error: 'Network not found' }, 404);
          const page = Number(match[2]);
          return jsonResponse({
            network: NETWORKS[0],
            page,
            totalPages: 2,
            results: page === 1 ? [mediaItem(1), mediaItem(2)] : [mediaItem(2), mediaItem(3)],
          });
        }
        return jsonResponse({ error: 'unexpected' }, 500);
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is registered by default and lists networks as string-id entities', async () => {
    expect(getBrowseSource('seerr-networks')).toBe(seerrNetworksSource);
    const entities = await seerrNetworksSource.listEntities();
    expect(entities).toEqual([
      { id: '213', name: 'Netflix', logoUrl: '/img/netflix.png' },
      { id: '49', name: 'HBO', logoUrl: null },
    ]);
  });

  it('hides the row (no entities) when Seerr is unconfigured', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ configured: false, networks: [] })),
    );
    expect(await seerrNetworksSource.listEntities()).toEqual([]);
  });

  it('pager loads page 1 then page 2 and de-duplicates overlapping items', async () => {
    const states: CollectionPagerState[] = [];
    const pager = createCollectionPager(seerrNetworksSource, '213', (s) => states.push(s));
    await pager.start();
    expect(pager.getState()).toMatchObject({
      title: 'Netflix',
      page: 1,
      totalPages: 2,
      loading: false,
      hasMore: true,
      error: null,
    });
    expect(pager.getState().items).toHaveLength(2);

    await pager.loadMore();
    const state = pager.getState();
    expect(state.page).toBe(2);
    expect(state.hasMore).toBe(false);
    expect(state.items.map((item) => seerrNetworksSource.itemKey(item as never))).toEqual([
      'tv-1',
      'tv-2',
      'tv-3',
    ]);
    await pager.loadMore();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it('surfaces an error state for an unknown network (404) and a non-numeric id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pager = createCollectionPager(seerrNetworksSource, '999', () => undefined);
    await pager.start();
    expect(pager.getState()).toMatchObject({ error: 'Network not found', loading: false });
    expect(pager.getState().items).toHaveLength(0);

    const bad = createCollectionPager(seerrNetworksSource, 'abc', () => undefined);
    await bad.start();
    expect(bad.getState().error).toBe('Unknown network');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('retry after a failed first page reloads page 1', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pager = createCollectionPager(seerrNetworksSource, '999', () => undefined);
    await pager.start();
    await pager.retry();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe('CollectionPageView', () => {
  it('renders the toolbar with a labelled back key and a loading state', () => {
    const html = renderToStaticMarkup(
      <CollectionPageView source={seerrNetworksSource} entityId="213" host={host} />,
    );
    expect(html).toContain('aria-label="Back to Discover"');
    expect(html).toContain('Loading Networks...');
    expect(html).toContain('role="status"');
  });
});

describe('CollectionUnavailableView', () => {
  it('keeps the back key when the source is unknown', () => {
    const html = renderToStaticMarkup(<CollectionUnavailableView />);
    expect(html).toContain('aria-label="Back to Discover"');
    expect(html).toContain('This collection is not available.');
    expect(html).toContain('role="alert"');
  });
});

describe('browse routes and back handling', () => {
  let win: FakeWindow;
  beforeEach(() => {
    resetLayersForTests();
    win = installFakeWindow('');
    initHistory('#/discover');
  });
  afterEach(() => {
    resetLayersForTests();
    vi.unstubAllGlobals();
  });

  it('clicking a network pushes the generic browse route', () => {
    openBrowseEntity('seerr-networks', '213');
    expect(win.currentHash()).toBe('#/discover/browse/seerr-networks/213');
    expect(win.historyLength()).toBe(2);
    expect(parseRoute(win.currentHash())).toEqual({
      tab: 'discover',
      filter: 'all',
      browse: { sourceId: 'seerr-networks', entityId: '213' },
    });
  });

  it('back key returns to #/discover and leaves no extra entry', async () => {
    openBrowseEntity('seerr-networks', '213');
    goBackOrHome();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
    expect(win.index()).toBe(0);
  });

  it('back key on a deep link lands on home instead of leaving the site', async () => {
    resetLayersForTests();
    win = installFakeWindow('#/discover/browse/seerr-networks/213');
    initHistory('#/discover/browse/seerr-networks/213');
    expect(win.historyLength()).toBe(2);
    goBackOrHome();
    await win.flush();
    expect(win.currentHash()).toBe('');
    applyLanding(HOME_ROUTE);
    expect(win.currentHash()).toBe('#/discover');
  });

  it('formats and rejects malformed browse hashes', () => {
    const route = { tab: 'discover', filter: 'all', browse: { sourceId: 'a-b', entityId: 'x.1' } } as const;
    expect(formatRoute(route)).toBe('#/discover/browse/a-b/x.1');
    expect(parseRoute(formatRoute(route))).toEqual(route);
    expect(parseRoute('#/discover/browse/seerr-networks')).toEqual(HOME_ROUTE);
    expect(parseRoute('#/discover/browse/seerr-networks/')).toEqual(HOME_ROUTE);
    expect(parseRoute('#/discover/browse/UP$/1')).toEqual(HOME_ROUTE);
    expect(parseRoute('#/discover/browse/a/%E0%A4%A')).toEqual(HOME_ROUTE);
  });
});

interface Studio {
  readonly id: number;
  readonly name: string;
}

describe('adding a second source needs no core edits', () => {
  const studioSource: BrowseCollectionSource<Studio> = {
    id: 'fake-studios',
    rowTitle: 'Studios',
    listEntities: async () => [{ id: 's1', name: 'Acme Pictures', logoUrl: null }],
    loadPage: async (entityId, page) => ({
      title: `Studio ${entityId}`,
      logoUrl: null,
      page,
      totalPages: 1,
      items: [{ id: 7, name: 'Film Seven' }],
    }),
    itemKey: (item) => String(item.id),
    renderItem: (item, open): ReactNode => (
      <button type="button" onClick={open}>
        {item.name}
      </button>
    ),
    onOpenItem: (_item, h) => h.openDetail({ provider: 'seerr', kind: 'movie', id: '7' }),
  };

  afterEach(() => {
    unregisterBrowseSource('fake-studios');
  });

  it('registers into the registry and drives a row, a route and a page', async () => {
    registerBrowseSource(studioSource);
    const registered = listBrowseSources().map((s) => s.id);
    expect(registered).toEqual(expect.arrayContaining(['seerr-networks', 'fake-studios']));

    const source = getBrowseSource('fake-studios');
    expect(source).toBeDefined();
    if (!source) return;

    const entities = await source.listEntities();
    const rowHtml = renderToStaticMarkup(
      <BrowseEntityRow
        rowKey="browse_fake-studios"
        title={source.rowTitle}
        entities={entities}
        isFocused={false}
        registerRowRef={noRegister}
        onOpenEntity={vi.fn()}
      />,
    );
    expect(rowHtml).toContain('aria-label="Studios"');
    expect(rowHtml).toContain('aria-label="Acme Pictures"');

    const win = installFakeWindow('');
    initHistory('#/discover');
    openBrowseEntity(source.id, 's1');
    expect(parseRoute(win.currentHash()).browse).toEqual({ sourceId: 'fake-studios', entityId: 's1' });
    vi.unstubAllGlobals();

    const pager = createCollectionPager(source, 's1', () => undefined);
    await pager.start();
    expect(pager.getState()).toMatchObject({ title: 'Studio s1', hasMore: false });

    const openDetail = vi.fn();
    const first = pager.getState().items[0];
    source.onOpenItem(first, { openDetail });
    expect(openDetail).toHaveBeenCalledWith({ provider: 'seerr', kind: 'movie', id: '7' });

    const pageHtml = renderToStaticMarkup(
      <CollectionPageView source={source} entityId="s1" host={host} />,
    );
    expect(pageHtml).toContain('aria-label="Back to Discover"');
  });
});
