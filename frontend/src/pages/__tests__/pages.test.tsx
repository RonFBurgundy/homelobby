import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { Newspaper } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Header, NavHub } from '../../components/layout';
import { BUILTIN_PAGE_IDS, parseRoute } from '../../navigation';
import {
  createDefaultPageRegistry,
  createPageRegistry,
  getDefaultPageRegistry,
  isTabVisible,
  landingTab,
  renderableTab,
  visibleNavItems,
  type PageContext,
  type PageDef,
} from '..';

const MEDIA_IDS = ['movies_tv', 'music', 'books', 'audiobooks'];

function shelfPage(overrides: Partial<PageDef> = {}): PageDef {
  return {
    id: 'shelfarr',
    label: 'Shelfarr',
    description: 'Comic library',
    group: 'media',
    icon: Newspaper,
    order: 35,
    mobile: true,
    requiresAnyFeature: ['shelfarr'],
    render: () => <section data-testid="shelf-view">Shelf contents</section>,
    ...overrides,
  };
}

function context(overrides: Partial<PageContext> = {}): PageContext {
  return {
    user: { id: 1, username: 'alice', role: 'user' },
    isAdmin: false,
    csrfToken: 'csrf',
    availableFeatures: new Set<string>(),
    featureKey: '',
    navigate: vi.fn(),
    refreshFeatures: vi.fn(),
    refreshAppInfo: vi.fn(),
    filter: 'all',
    status: {
      available: false,
      state: {
        overview: null,
        statusByServiceId: new Map(),
        loading: false,
        refreshing: false,
        error: null,
        refreshNow: () => Promise.resolve(),
      },
    },
    initialSearch: '',
    pageState: { get: () => undefined, set: () => undefined },
    ...overrides,
  };
}

function header(items: ReadonlyArray<PageDef>, activeTab = 'services'): string {
  return renderToStaticMarkup(
    <Header
      appName="Home Lobby"
      appLogoUrl={null}
      username="alice"
      role="user"
      navItems={items}
      discoverFilters={[]}
      activeDiscoverFilter={null}
      onDiscoverFilterChange={vi.fn()}
      activeTab={activeTab}
      onTabChange={vi.fn()}
      isMenuOpen={false}
      onToggleMenu={vi.fn()}
      onSignOut={vi.fn()}
      health={null}
      healthError={null}
      csrfToken="csrf"
      userId={1}
      availableFeatures={new Set<string>()}
      onOpenAccountSection={vi.fn()}
      homeTab="services"
    />,
  );
}

function hub(items: ReadonlyArray<PageDef>): string {
  return renderToStaticMarkup(
    <NavHub
      isOpen
      navItems={items}
      onClose={vi.fn()}
      activeTab="services"
      onTabChange={vi.fn()}
      appName="Home Lobby"
      username="alice"
      role="user"
      health={null}
      healthError={null}
      onSignOut={vi.fn()}
    />,
  );
}

const unregister: Array<() => void> = [];
afterEach(() => {
  for (const release of unregister.splice(0)) release();
});

describe('page registry rules', () => {
  it('rejects a bad id and a duplicate id, and orders by order then registration', () => {
    const registry = createPageRegistry();
    expect(() => registry.register(shelfPage({ id: 'Bad Id' }))).toThrow(/Invalid page id/);
    expect(() => registry.register(shelfPage({ id: '' }))).toThrow(/Invalid page id/);
    unregister.push(registry.register(shelfPage({ id: 'b', order: 2 })));
    unregister.push(registry.register(shelfPage({ id: 'a', order: 2 })));
    unregister.push(registry.register(shelfPage({ id: 'c', order: 1 })));
    expect(() => registry.register(shelfPage({ id: 'a' }))).toThrow(/Duplicate page id/);
    expect(registry.list().map((page) => page.id)).toEqual(['c', 'b', 'a']);
    expect(registry.list()).toBe(registry.list());
    expect(registry.get('a')?.id).toBe('a');
    expect(registry.get('missing')).toBeUndefined();
  });

  it('unregisters, frees the id and the route', () => {
    const registry = createPageRegistry();
    const release = registry.register(shelfPage());
    expect(parseRoute('#/shelfarr').tab).toBe('shelfarr');
    release();
    release();
    expect(registry.get('shelfarr')).toBeUndefined();
    expect(parseRoute('#/shelfarr').tab).toBe('discover');
    unregister.push(registry.register(shelfPage()));
  });
});

describe('default pages', () => {
  it('match the previous fixed list exactly', () => {
    const rows = createDefaultPageRegistry()
      .list()
      .map((page) => [
        page.id,
        page.label,
        page.group,
        page.order,
        page.requiresAnyFeature ?? null,
        page.mobile === true,
        page.adminOnly === true,
        page.usesDiscoverFeatures === true,
        page.hiddenFromMenu === true,
      ]);
    expect(rows).toEqual([
      ['discover', 'Discover', 'media', 10, null, true, false, true, false],
      ['music', 'Music', 'media', 20, ['music'], true, false, false, true],
      ['music-library', 'Music library', 'media', 21, ['music_library'], false, false, false, true],
      ['books', 'Books', 'media', 30, ['books'], true, false, false, true],
      ['audiobooks', 'Audiobooks', 'media', 31, ['audiobooks'], true, false, false, true],
      ['podcasts', 'Podcasts', 'media', 32, ['podcasts'], false, false, false, true],
      ['comics', 'Comics', 'media', 33, ['comics'], false, false, false, true],
      ['requests', 'My requests', 'media', 40, null, true, false, true, false],
      ['issues', 'Issues', 'media', 50, ['issues'], false, false, true, false],
      ['services', 'Services', 'homelab', 60, null, false, false, false, false],
      ['status', 'Status', 'homelab', 70, ['status'], false, false, false, false],
      ['stats', 'Stats', 'homelab', 80, null, false, false, false, false],
      ['upgrades', 'Upgrades', 'homelab', 90, ['upgrades'], false, false, false, false],
      ['guides', 'Guides', 'homelab', 100, null, false, false, false, false],
      ['settings', 'Settings', 'homelab', 110, null, false, true, false, false],
      ['account', 'Account', 'homelab', 120, null, false, false, false, true],
    ]);
  });

  it('keeps the route allow-list in navigation equal to the default pages', () => {
    expect([...BUILTIN_PAGE_IDS].sort()).toEqual(
      createDefaultPageRegistry()
        .list()
        .map((page) => page.id)
        .sort(),
    );
    expect(getDefaultPageRegistry()).toBe(getDefaultPageRegistry());
  });

  it('renders no menu entry for account yet always allows it', () => {
    const registry = createDefaultPageRegistry();
    const items = visibleNavItems(registry.list(), new Set<string>(), MEDIA_IDS, 'admin');
    expect(items.map((page) => page.id)).toEqual(['services', 'stats', 'guides', 'settings']);
    expect(isTabVisible('account', items, registry)).toBe(true);
    expect(isTabVisible('status', items, registry)).toBe(false);
    expect(landingTab(items)).toBe('services');
  });
});

describe('landingTab with a preferred page', () => {
  const registry = createDefaultPageRegistry();
  const all = new Set<string>(['movies_tv', 'music', 'books', 'audiobooks', 'comics', 'status', 'plex']);
  const items = visibleNavItems(registry.list(), all, MEDIA_IDS, 'admin');

  it('returns a preferred page that is in the menu', () => {
    expect(items.some((item) => item.id === 'status')).toBe(true);
    expect(landingTab(items, 'status')).toBe('status');
  });

  it('ignores a preferred page the user cannot see', () => {
    const plexOnly = visibleNavItems(registry.list(), new Set<string>(), MEDIA_IDS, 'user');
    expect(landingTab(plexOnly, 'status')).toBe('services');
  });

  it('ignores an unknown preferred page', () => {
    expect(landingTab(items, 'nonexistent')).toBe('discover');
  });

  it('ignores a hidden-from-menu preferred page', () => {
    expect(registry.get('account')?.hiddenFromMenu).toBe(true);
    expect(landingTab([...items, ...[registry.get('account')].filter((p): p is PageDef => !!p)], 'account')).toBe('discover');
  });

  it('falls back to the automatic page for null or undefined', () => {
    expect(landingTab(items, null)).toBe('discover');
    expect(landingTab(items, undefined)).toBe('discover');
  });
});

describe('renderableTab', () => {
  const registry = createDefaultPageRegistry();
  const items = visibleNavItems(registry.list(), new Set<string>(['movies_tv']), MEDIA_IDS, 'user');

  it('renders nothing while the URL names no page', () => {
    expect(renderableTab('discover', true, items, registry)).toBeNull();
  });

  it('renders nothing for a hidden tab', () => {
    expect(renderableTab('status', false, items, registry)).toBeNull();
  });

  it('renders a visible tab, and account which has no menu entry', () => {
    expect(renderableTab('discover', false, items, registry)).toBe('discover');
    expect(renderableTab('account', false, items, registry)).toBe('account');
  });
});

describe('a page registered from outside the core', () => {
  function setup(): { registry: ReturnType<typeof createPageRegistry>; release: () => void } {
    const registry = createDefaultPageRegistry();
    const release = registry.register(shelfPage());
    unregister.push(release);
    return { registry, release };
  }

  it('shows in Header, NavHub and the mobile bar only when its feature is available', () => {
    const { registry } = setup();
    const withFeature = visibleNavItems(registry.list(), new Set(['shelfarr']), MEDIA_IDS, 'user');
    const without = visibleNavItems(registry.list(), new Set<string>(), MEDIA_IDS, 'user');

    expect(without.map((page) => page.id)).not.toContain('shelfarr');
    expect(header(without)).not.toContain('aria-label="Shelfarr"');
    expect(hub(without)).not.toContain('Shelfarr');

    expect(withFeature.map((page) => page.id)).toContain('shelfarr');
    // Desktop bar and mobile bar each render one key.
    expect(header(withFeature).split('aria-label="Shelfarr"').length - 1).toBe(2);
    expect(hub(withFeature)).toContain('>Shelfarr</span>');
    expect(hub(withFeature)).toContain('Comic library');
  });

  it('stays out of the mobile bar without the mobile flag', () => {
    const registry = createPageRegistry();
    unregister.push(registry.register(shelfPage({ mobile: false })));
    const items = visibleNavItems(registry.list(), new Set(['shelfarr']), MEDIA_IDS, 'user');
    expect(header(items).split('aria-label="Shelfarr"').length - 1).toBe(1);
  });

  it('resolves from #/shelfarr and renders its view', () => {
    const { registry } = setup();
    expect(parseRoute('#/shelfarr')).toEqual({ tab: 'shelfarr', filter: 'all' });
    expect(parseRoute('#/SHELFARR/extra')).toEqual({ tab: 'shelfarr', filter: 'all' });
    const html = renderToStaticMarkup(<>{registry.get('shelfarr')?.render(context())}</>);
    expect(html).toContain('Shelf contents');
  });

  it('is not visible, so the shell redirects, while its feature is missing', () => {
    const { registry } = setup();
    const items = visibleNavItems(registry.list(), new Set<string>(), MEDIA_IDS, 'user');
    expect(isTabVisible('shelfarr', items, registry)).toBe(false);
    const available = visibleNavItems(registry.list(), new Set(['shelfarr']), MEDIA_IDS, 'user');
    expect(isTabVisible('shelfarr', available, registry)).toBe(true);
  });

  it('disappears from menus, routes and visibility after unregistering', () => {
    const { registry, release } = setup();
    release();
    const items = visibleNavItems(registry.list(), new Set(['shelfarr']), MEDIA_IDS, 'user');
    expect(items.map((page) => page.id)).not.toContain('shelfarr');
    expect(header(items)).not.toContain('Shelfarr');
    expect(isTabVisible('shelfarr', items, registry)).toBe(false);
    expect(parseRoute('#/shelfarr').tab).toBe('discover');
  });

  it('can be admin-only and hidden from the menu', () => {
    const registry = createPageRegistry();
    unregister.push(registry.register(shelfPage({ requiresAnyFeature: undefined, adminOnly: true })));
    expect(visibleNavItems(registry.list(), new Set<string>(), MEDIA_IDS, 'user')).toEqual([]);
    expect(visibleNavItems(registry.list(), new Set<string>(), MEDIA_IDS, 'admin')).toHaveLength(1);
  });
});

describe('the shell names no integration', () => {
  // `signInWithPlex` is the auth hook's own name; sign-in is core, so only that identifier is exempt.
  const NAMES =
    /plex|seerr|tautulli|shelfmark|jellyfin|sonarr|radarr|lidarr|audiobookshelf|hardcover|calibre|kindle|kobo/i;
  const FILES = [
    '../../App.tsx',
    '../../components/layout/Header.tsx',
    '../../components/layout/NavHub.tsx',
    '../../navigation/history.ts',
    '../registry.ts',
    '../visibility.ts',
    '../types.ts',
  ];

  it.each(FILES)('%s', (file) => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('signInWithPlex', '');
    expect(source).not.toMatch(NAMES);
  });
});
