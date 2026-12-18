import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowseEntityRow,
  CollectionPageView,
  browseRowKey,
  createCollectionPager,
  getBrowseSource,
  listBrowseSources,
  openBrowseEntity,
  seerrNetworksSource,
  seerrStudiosSource,
  type BrowseHost,
} from '../browse';
import { installFakeWindow, type FakeWindow } from './fake-window';
import { goBackOrHome, initHistory, parseRoute } from '../../navigation';
import { resetLayersForTests } from '../../navigation/layers';
import { buildBrowseRows } from '../../discover/providers';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 404 ? 'Not Found' : 'OK',
    headers: { 'content-type': 'application/json' },
  });
}

const STUDIOS = [
  { id: 420, name: 'Marvel Studios', logoUrl: '/img/marvel.png' },
  { id: 41077, name: 'A24', logoUrl: null },
];

function movieItem(id: number): Record<string, unknown> {
  return {
    id,
    mediaType: 'movie',
    title: `Film ${id}`,
    overview: '',
    releaseDate: '2024-01-01',
    posterUrl: null,
    voteAverage: 7.5,
    status: 'unknown',
  };
}

const host: BrowseHost = { openDetail: vi.fn() };
const noRegister = (): void => undefined;

describe('Studios row and adapter', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/requests/media/studios') {
          return jsonResponse({ configured: true, studios: STUDIOS });
        }
        const match = /studio\/(\d+)\?page=(\d+)/.exec(url);
        if (match) {
          if (match[1] !== '420') return jsonResponse({ error: 'Studio not found' }, 404);
          const page = Number(match[2]);
          return jsonResponse({
            studio: STUDIOS[0],
            page,
            totalPages: 2,
            results: page === 1 ? [movieItem(1), movieItem(2)] : [movieItem(2), movieItem(3)],
          });
        }
        return jsonResponse({ error: 'unexpected' }, 500);
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is registered by default, after networks, and lists studios as string-id entities', async () => {
    expect(getBrowseSource('seerr-studios')).toBe(seerrStudiosSource);
    const ids = listBrowseSources().map((s) => s.id);
    expect(ids.indexOf('seerr-networks')).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf('seerr-studios')).toBe(ids.indexOf('seerr-networks') + 1);
    expect(await seerrStudiosSource.listEntities()).toEqual([
      { id: '420', name: 'Marvel Studios', logoUrl: '/img/marvel.png' },
      { id: '41077', name: 'A24', logoUrl: null },
    ]);
  });

  it('composes a single Studios row after Networks and no per-studio rows', () => {
    const entries = buildBrowseRows({
      'seerr-networks': [{ id: '213', name: 'Netflix', logoUrl: null }],
      'seerr-studios': STUDIOS.map((s) => ({ id: String(s.id), name: s.name, logoUrl: s.logoUrl })),
    });
    expect(entries.map((e) => e.key)).toEqual([
      browseRowKey(seerrNetworksSource.id),
      browseRowKey(seerrStudiosSource.id),
    ]);
    expect(entries.map((e) => e.title)).toEqual(['Networks', 'Studios']);
    expect(entries.some((e) => e.key.startsWith('studio_'))).toBe(false);
  });

  it('renders logo cards, falling back to the name when a studio has no logo', () => {
    const html = renderToStaticMarkup(
      <BrowseEntityRow
        rowKey="browse_seerr-studios"
        title="Studios"
        entities={STUDIOS.map((s) => ({ id: String(s.id), name: s.name, logoUrl: s.logoUrl }))}
        isFocused={true}
        registerRowRef={noRegister}
        onOpenEntity={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Studios"');
    expect(html).toContain('src="/img/marvel.png"');
    expect(html).toContain('>A24</span>');
    expect(html).not.toContain('>Marvel Studios</span>');
  });

  it('hides the row when Seerr is unconfigured', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ configured: false, studios: [] })));
    expect(await seerrStudiosSource.listEntities()).toEqual([]);
  });

  it('pages movies, de-duplicating overlap, and stops at the last page', async () => {
    const pager = createCollectionPager(seerrStudiosSource, '420', () => undefined);
    await pager.start();
    expect(pager.getState()).toMatchObject({
      title: 'Marvel Studios',
      page: 1,
      totalPages: 2,
      hasMore: true,
      error: null,
    });
    await pager.loadMore();
    const state = pager.getState();
    expect(state.page).toBe(2);
    expect(state.hasMore).toBe(false);
    expect(state.items.map((item) => seerrStudiosSource.itemKey(item as never))).toEqual([
      'movie-1',
      'movie-2',
      'movie-3',
    ]);
    await pager.loadMore();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it('surfaces errors for an unknown studio (404) and a non-numeric id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const missing = createCollectionPager(seerrStudiosSource, '999', () => undefined);
    await missing.start();
    expect(missing.getState()).toMatchObject({ error: 'Studio not found', loading: false });
    const bad = createCollectionPager(seerrStudiosSource, 'abc', () => undefined);
    await bad.start();
    expect(bad.getState().error).toBe('Unknown studio');
    warn.mockRestore();
  });

  it('page view renders the Studios toolbar and loading state', () => {
    const html = renderToStaticMarkup(
      <CollectionPageView source={seerrStudiosSource} entityId="420" host={host} />,
    );
    expect(html).toContain('aria-label="Back to Discover"');
    expect(html).toContain('Loading Studios...');
  });
});

describe('studio navigation round-trip', () => {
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

  it('opening a studio pushes the browse route and back returns to Discover', async () => {
    openBrowseEntity('seerr-studios', '420');
    expect(win.currentHash()).toBe('#/discover/browse/seerr-studios/420');
    expect(parseRoute(win.currentHash())).toEqual({
      tab: 'discover',
      filter: 'all',
      browse: { sourceId: 'seerr-studios', entityId: '420' },
    });
    goBackOrHome();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
    expect(win.index()).toBe(0);
  });
});
