// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Newspaper } from 'lucide-react';
import {
  DISCOVER_ALL_ICON,
  createDefaultDiscoverRegistry,
  filterDiscoverRegistry,
  type DiscoverRegistry,
} from '../../../discover';
import { initHistory, navigate, parseRoute, subscribe } from '../../../navigation';
import { createDefaultPageRegistry, visibleNavItems } from '../../../pages';
import '../../../pages/builtin';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { DiscoverTypeKeys, Header } from '../../layout';
import { ALL_FEATURES } from '../all-features';

const PAGES = createDefaultPageRegistry().list();

function navItems(registry: DiscoverRegistry, available: ReadonlySet<string>) {
  const features = registry.filters().flatMap((filter) => filter.requiresAnyFeature ?? []);
  return visibleNavItems(PAGES, available, features, 'user');
}

/** Route changes, pushed or stepped back to, as the app hears them. */
function subscribeRoute(listener: () => void): () => void {
  const unsubscribe = subscribe(listener);
  window.addEventListener('popstate', listener);
  return () => {
    unsubscribe();
    window.removeEventListener('popstate', listener);
  };
}

/** The header wired to the real hash route, the way the app wires it. */
function RoutedHeader({
  registry,
  available,
}: {
  readonly registry: DiscoverRegistry;
  readonly available: ReadonlySet<string>;
}): JSX.Element {
  const hash = useSyncExternalStore(subscribeRoute, () => window.location.hash);
  const route = parseRoute(hash);
  return (
    <Header
      appName="Home Lobby"
      appLogoUrl={null}
      username="alice"
      role="user"
      navItems={navItems(registry, available)}
      discoverFilters={[
        { id: 'all', label: 'All', icon: DISCOVER_ALL_ICON },
        ...filterDiscoverRegistry(registry, available).filters(),
      ]}
      activeDiscoverFilter={route.tab === 'discover' ? route.filter : null}
      onDiscoverFilterChange={(filter) => navigate({ tab: 'discover', filter })}
      activeTab={route.tab}
      onTabChange={(tab) => navigate({ tab, filter: 'all' })}
      isMenuOpen={false}
      onToggleMenu={vi.fn()}
      onSignOut={vi.fn()}
      health={null}
      healthError={null}
      csrfToken="csrf"
      userId={1}
      availableFeatures={available}
      onOpenAccountSection={vi.fn()}
      homeTab="discover"
    />
  );
}

function mount(
  registry: DiscoverRegistry = createDefaultDiscoverRegistry(),
  available: ReadonlySet<string> = ALL_FEATURES,
) {
  stubFetch({
    'GET /api/account/notifications/unread-count': { unread: 0 },
    'GET /api/account/trackseerr/notifications/unread-count': { configured: true, unread: 0 },
  });
  initHistory('#/requests');
  const view = renderWithProviders(<RoutedHeader registry={registry} available={available} />);
  const [desktop, mobile] = screen.getAllByRole('navigation', { name: 'Primary navigation' });
  if (!desktop || !mobile) throw new Error('Expected a desktop and a mobile bay');
  return { ...view, desktop, mobile };
}

const names = (bay: HTMLElement): string[] =>
  within(bay)
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? '');

const TYPES = ['All', 'Movies', 'TV', 'Music', 'Books', 'Audiobooks', 'Comics', 'Podcasts'];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '#');
});

describe('Header Discover type keys', () => {
  it('renders All, the types and the other pages as icon-only keys', () => {
    const { desktop, mobile } = mount();
    expect(names(desktop).slice(0, TYPES.length)).toEqual(TYPES);
    // Every other media page in the menu follows the type keys; the Discover page key is gone.
    expect(names(desktop).slice(TYPES.length).sort()).toEqual(
      ['Issues', 'My requests'].sort(),
    );
    expect(names(mobile)).toEqual(TYPES);
    for (const bay of [desktop, mobile]) {
      expect(bay.textContent).toBe('');
      for (const button of within(bay).getAllByRole('button')) {
        expect(button.getAttribute('title')).toBe(button.getAttribute('aria-label'));
        expect(button.querySelector('svg')).not.toBeNull();
      }
    }
  });

  it('opens a Discover filter from another page and lights its key', async () => {
    const { user, desktop, mobile } = mount();
    const music = within(desktop).getByRole('button', { name: 'Music' });
    expect(music.getAttribute('aria-current')).toBeNull();
    expect(
      within(desktop).getByRole('button', { name: 'My requests' }).getAttribute('aria-current'),
    ).toBe('page');

    await user.click(music);
    expect(window.location.hash).toBe('#/discover/music');
    expect(music.getAttribute('aria-current')).toBe('page');
    expect(music.querySelector('.tape-deck-indicator')).not.toBeNull();

    await user.click(within(mobile).getByRole('button', { name: 'All' }));
    // All is home, so navigation steps back to it rather than pushing.
    await waitFor(() => expect(music.getAttribute('aria-current')).toBeNull());
    expect(parseRoute(window.location.hash)).toEqual({ tab: 'discover', filter: 'all' });
  });

  it('drops an open section when its own type key is tapped', async () => {
    const { user, desktop } = mount();
    navigate({ tab: 'discover', filter: 'music', section: 'library' });
    await user.click(within(desktop).getByRole('button', { name: 'Music' }));
    expect(window.location.hash).toBe('#/discover/music');
  });

  it('offers only the types this viewer has', () => {
    const { desktop } = mount(createDefaultDiscoverRegistry(), new Set(['music']));
    expect(names(desktop).filter((name) => TYPES.includes(name))).toEqual(['All', 'Music']);
  });

  it('shows a newly registered integration with its own icon', async () => {
    const registry = createDefaultDiscoverRegistry();
    registry.register({
      id: 'panelfeed',
      order: 90,
      useProvider: () => ({
        load: { start: () => Promise.resolve(null), apply: () => undefined },
        configured: false,
        buildRows: () => [],
      }),
      filters: [
        { id: 'zines', label: 'Zines', icon: Newspaper, order: 60, render: () => null },
      ],
    });
    const { user, desktop, mobile } = mount(registry);
    for (const bay of [desktop, mobile]) {
      const key = within(bay).getByRole('button', { name: 'Zines' });
      expect(key.querySelector('svg.lucide-newspaper')).not.toBeNull();
    }
    await user.click(within(desktop).getByRole('button', { name: 'Zines' }));
    expect(window.location.hash).toBe('#/discover/zines');
  });
});

describe('DiscoverTypeKeys', () => {
  it('reports the tapped filter id', async () => {
    const onChange = vi.fn();
    const { user } = renderWithProviders(
      <DiscoverTypeKeys
        filters={[{ id: 'zines', label: 'Zines', icon: Newspaper }]}
        active={null}
        onChange={onChange}
        sizeClass="w-9"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Zines' }));
    expect(onChange).toHaveBeenCalledWith('zines');
  });
});
