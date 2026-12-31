import { DISCOVER_ALL_ICON, createDefaultDiscoverRegistry } from '../../discover';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseTabFromHash } from '../../App';
import { Header, NavHub } from '../layout';
import { createDefaultPageRegistry, visibleNavItems } from '../../pages';
import { formatRoute, isHomeRoute, parseRoute } from '../../navigation';
import { ALL_FEATURES } from './all-features';

// The menu pages: the always-reachable account page is not part of the menu lists.
const NAV_ITEMS = createDefaultPageRegistry().list().filter((page) => !page.hiddenFromMenu);
// The former music, books and audiobooks pages redirect into Discover, so they are no longer tabs of their own.
const VALID_TABS = createDefaultPageRegistry()
  .list()
  .map((page) => page.id)
  .filter((id) => !['music', 'music-library', 'books', 'audiobooks', 'comics', 'podcasts'].includes(id));
const ALL_ITEMS = NAV_ITEMS;
const PLEX_ONLY_ITEMS = visibleNavItems(NAV_ITEMS, new Set<string>(), ['movies_tv', 'music', 'books', 'audiobooks'], 'user');

describe('Unified media-first navigation', () => {
  it('partitions NAV_ITEMS into 3 media tabs and 6 homelab tabs', () => {
    const mediaIds = NAV_ITEMS.filter((item) => item.group === 'media').map((item) => item.id);
    const homelabIds = NAV_ITEMS.filter((item) => item.group === 'homelab').map((item) => item.id);

    expect(mediaIds).toEqual(['discover', 'requests', 'issues']);
    expect(homelabIds).toEqual(['services', 'status', 'stats', 'upgrades', 'guides', 'settings']);
  });

  it('parseTabFromHash defaults to discover, aliases #/movies to discover, and supports every tab', () => {
    expect(parseTabFromHash('')).toBe('discover');
    expect(parseTabFromHash('#/')).toBe('discover');
    expect(parseTabFromHash('#/unknown-route')).toBe('discover');
    expect(parseTabFromHash('#/movies')).toBe('discover');

    for (const tab of VALID_TABS) {
      expect(parseTabFromHash(`#/${tab}`)).toBe(tab);
      expect(parseTabFromHash(`#/${tab.toUpperCase()}`)).toBe(tab);
    }
  });

  it('parseRoute/formatRoute round-trip tab and discover filter routes, incl. legacy hashes', () => {
    expect(parseRoute('')).toEqual({ tab: 'discover', filter: 'all' });
    expect(parseRoute('#/discover')).toEqual({ tab: 'discover', filter: 'all' });
    expect(parseRoute('#/discover/music')).toEqual({ tab: 'discover', filter: 'music' });
    expect(parseRoute('#/DISCOVER/Audiobooks')).toEqual({ tab: 'discover', filter: 'audiobooks' });
    expect(parseRoute('#/discover/bogus')).toEqual({ tab: 'discover', filter: 'all' });
    expect(parseRoute('#/movies')).toEqual({ tab: 'discover', filter: 'movies' });
    expect(parseRoute('#/tv')).toEqual({ tab: 'discover', filter: 'tv' });
    expect(parseRoute('#/stats')).toEqual({ tab: 'stats', filter: 'all' });
    expect(parseRoute('#/stats/anything')).toEqual({ tab: 'stats', filter: 'all' });

    expect(formatRoute({ tab: 'discover', filter: 'all' })).toBe('#/discover');
    expect(formatRoute({ tab: 'discover', filter: 'tv' })).toBe('#/discover/tv');
    expect(formatRoute({ tab: 'requests', filter: 'all' })).toBe('#/requests');
    for (const tab of VALID_TABS) {
      expect(parseRoute(formatRoute({ tab, filter: 'all' })).tab).toBe(tab);
    }
    expect(isHomeRoute(parseRoute('#/discover'))).toBe(true);
    expect(isHomeRoute(parseRoute('#/discover/tv'))).toBe(false);
  });

  it('parseRoute/formatRoute handle the generic browse collection route', () => {
    const route = {
      tab: 'discover',
      filter: 'all',
      browse: { sourceId: 'seerr-networks', entityId: '213' },
    } as const;
    expect(formatRoute(route)).toBe('#/discover/browse/seerr-networks/213');
    expect(parseRoute('#/discover/browse/seerr-networks/213')).toEqual(route);
    expect(parseRoute('#/Discover/Browse/Seerr-Networks/213')).toEqual(route);
    expect(isHomeRoute(route)).toBe(false);
    expect(parseTabFromHash('#/discover/browse/seerr-networks/213')).toBe('discover');
  });

  it('Header renders media transport bay, clickable user chip, and NotificationBell', () => {
    const html = renderToStaticMarkup(
      <Header
        appName="Home Lobby"
        appLogoUrl={null}
        username="alice"
        role="admin"
        navItems={ALL_ITEMS}
        discoverFilters={[
          { id: 'all', label: 'All', icon: DISCOVER_ALL_ICON },
          ...createDefaultDiscoverRegistry().filters(),
        ]}
        activeDiscoverFilter={null}
        onDiscoverFilterChange={vi.fn()}
        activeTab="account"
        onTabChange={vi.fn()}
        isMenuOpen={false}
        onToggleMenu={vi.fn()}
        onSignOut={vi.fn()}
        health={null}
        healthError={null}
        csrfToken="csrf-123"
        userId={1}
        availableFeatures={ALL_FEATURES}
        onOpenAccountSection={vi.fn()}
        homeTab="services"
      />,
    );

    for (const label of ['All', 'Movies', 'TV', 'Music', 'Books', 'Audiobooks']) {
      expect(html).toContain(`aria-label="${label}"`);
    }
    expect(html).not.toContain('aria-label="Discover"');
    expect(html).not.toContain('aria-label="Movies &amp; TV"');
    expect(html).toContain('aria-label="My requests"');
    expect(html).toContain('aria-label="Issues"');
    expect(html).not.toContain('aria-label="Services"');
    expect(html).not.toContain('aria-label="Upgrades"');
    expect(html).toContain('aria-label="Account settings for alice"');
    expect(html).toContain('aria-label="Notifications"');
  });

  it('Header renders the default logo mark when appLogoUrl is null and the custom logo when set', () => {
    const base = {
      appName: 'Home Lobby',
      username: 'alice',
      role: 'admin' as const,
      navItems: ALL_ITEMS,
      discoverFilters: [],
      activeDiscoverFilter: null,
      onDiscoverFilterChange: vi.fn(),
      activeTab: 'account' as const,
      onTabChange: vi.fn(),
      isMenuOpen: false,
      onToggleMenu: vi.fn(),
      onSignOut: vi.fn(),
      health: null,
      healthError: null,
      csrfToken: 'csrf-123',
      userId: 1,
      availableFeatures: ALL_FEATURES,
      onOpenAccountSection: vi.fn(),
      homeTab: 'discover',
    };
    const fallback = renderToStaticMarkup(<Header {...base} appLogoUrl={null} />);
    expect(fallback).toContain('src="/logo-mark.svg"');
    const custom = renderToStaticMarkup(<Header {...base} appLogoUrl="/uploads/custom.png" />);
    expect(custom).toContain('src="/uploads/custom.png"');
    expect(custom).not.toContain('/logo-mark.svg');
  });

  it('NavHub renders Media and Homelab sections and clickable account footer card', () => {
    const html = renderToStaticMarkup(
      <NavHub
        isOpen={true}
        navItems={ALL_ITEMS}
        onClose={vi.fn()}
        activeTab="services"
        onTabChange={vi.fn()}
        appName="Home Lobby"
        username="alice"
        role="admin"
        health={null}
        healthError={null}
        onSignOut={vi.fn()}
      />,
    );

    expect(html).toContain('>Media</p>');
    expect(html).toContain('>Homelab</p>');
    expect(html).toContain('Discover');
    expect(html).not.toContain('Movies &amp; TV');
    expect(html).toContain('Services');
    expect(html).toContain('Upgrades');
    expect(html).toContain('aria-label="Open account settings for alice"');
    expect(html).toContain('Account');
  });

  it('Header and NavHub hide every unconfigured feature for a Plex-only install', () => {
    const header = renderToStaticMarkup(
      <Header
        appName="Home Lobby"
        appLogoUrl={null}
        username="alice"
        role="admin"
        navItems={PLEX_ONLY_ITEMS}
        discoverFilters={[]}
        activeDiscoverFilter={null}
        onDiscoverFilterChange={vi.fn()}
        activeTab="services"
        onTabChange={vi.fn()}
        isMenuOpen={false}
        onToggleMenu={vi.fn()}
        onSignOut={vi.fn()}
        health={null}
        healthError={null}
        csrfToken="csrf-123"
        userId={1}
        availableFeatures={new Set<string>()}
        onOpenAccountSection={vi.fn()}
        homeTab="services"
      />,
    );
    for (const label of ['Discover', 'Music', 'Books', 'Audiobooks', 'My requests', 'Issues']) {
      expect(header).not.toContain(`aria-label="${label}"`);
    }
    expect(header).toContain('aria-label="Account settings for alice"');

    const hub = renderToStaticMarkup(
      <NavHub
        isOpen={true}
        navItems={PLEX_ONLY_ITEMS}
        onClose={vi.fn()}
        activeTab="services"
        onTabChange={vi.fn()}
        appName="Home Lobby"
        username="alice"
        role="admin"
        health={null}
        healthError={null}
        onSignOut={vi.fn()}
      />,
    );
    expect(hub).not.toContain('>Media</p>');
    expect(hub).toContain('>Homelab</p>');
    expect(hub).toContain('Services');
    expect(hub).toContain('>Stats</span>');
    for (const label of ['Discover', 'Music', 'Books', 'Audiobooks', 'Issues', 'Status', 'Upgrades']) {
      expect(hub).not.toContain(`>${label}</span>`);
    }
  });
});
