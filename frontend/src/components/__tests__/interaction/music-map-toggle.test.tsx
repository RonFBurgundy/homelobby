// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TitleActionsProvider } from '../../../actions';
import { createDiscoverSectionRegistry } from '../../../discover/sections';
import { clearMusicOnboardingCache } from '../../../discover/providers/music';
import { FeaturesProvider } from '../../../features';
import type { PageContext } from '../../../pages';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { RoutedDiscover } from '../../../test/routedDiscover';
import { Library } from 'lucide-react';
import { ALL_FEATURES } from '../all-features';

const LEGACY_KEY = 'homelobby.discover.music.view';

const PAGE_CONTEXT = { csrfToken: 'csrf-1' } as PageContext;

function musicSections() {
  const sections = createDiscoverSectionRegistry();
  sections.register({
    filterId: 'music',
    id: 'playlists',
    label: 'Playlists & mixes',
    icon: Library,
    order: 1,
    render: () => <p>Fake playlists page</p>,
  });
  return sections;
}

/** `routed` follows real history, with one Music page, as the app does. */
function mount(routed = false) {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const { calls } = stubFetch({
    'GET /api/banners': { banners: [] },
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/stats/footer': { stats: [] },
    'GET /api/requests/recent': { items: [] },
    'GET /api/requests/music/for-me': {
      configured: true,
      rows: [],
      setup: { hasPicks: true, hasListens: true, listenbrainzConnected: true },
    },
    'GET /api/taste/sources': {
      sources: [{ id: 'spotify', label: 'Spotify', signals: ['recent'] }],
    },
    'GET /api/taste/map?window=365d': {
      genres: [],
      artists: [],
      links: [],
      window: '365d',
      builtAt: '2026-01-01T00:00:00Z',
      status: 'ready',
      name: 'sam',
      deezerId: '',
      imageUrl: '',
    },
  });
  if (routed) window.history.replaceState(null, '', '#/discover/music');
  const discoverProps = {
    active: true,
    isAdmin: false,
    csrfToken: 'csrf-1',
    userId: 1,
    availableFeatures: ALL_FEATURES,
    onNavigate: vi.fn(),
  };
  const view = renderWithProviders(
    <FeaturesProvider available={ALL_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        {routed ? (
          <RoutedDiscover {...discoverProps} pageContext={PAGE_CONTEXT} sections={musicSections()} />
        ) : (
          <DiscoverWithTypeKeys {...discoverProps} initialFilter="music" />
        )}
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
  return { ...view, calls };
}

/** The Map key, once the taste sources have brought it alive. */
async function readyMapKey(): Promise<HTMLElement> {
  const key = await screen.findByRole('button', { name: 'Taste map' });
  await vi.waitFor(() => expect(key.getAttribute('aria-disabled')).toBe('false'));
  return key;
}

const queryMap = (): HTMLElement | null => screen.queryByRole('region', { name: 'Taste map' });

afterEach(() => {
  cleanup();
  clearMusicOnboardingCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', window.location.pathname);
});

describe('the Music Map key', () => {
  it('is the only view key in the tool row', async () => {
    mount();
    await readyMapKey();
    expect(screen.getAllByRole('button', { name: 'Taste map' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Rows view' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Map view' })).toBeNull();
  });

  it('opens the map on the first click and goes back to the rows on the second', async () => {
    const { user, calls } = mount();
    const key = await readyMapKey();
    expect(key.getAttribute('aria-pressed')).toBe('false');

    await user.click(key);
    expect(key.getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByRole('region', { name: 'Taste map' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'GET' && c.url === '/api/taste/map?window=365d')).toBe(true);

    await user.click(key);
    expect(key.getAttribute('aria-pressed')).toBe('false');
    expect(queryMap()).toBeNull();
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('is back on the rows after visiting another type', async () => {
    const { user } = mount();
    await user.click(await readyMapKey());
    expect(await screen.findByRole('region', { name: 'Taste map' })).toBeTruthy();

    await user.click(typeKey('Movies'));
    expect(screen.queryByRole('button', { name: 'Taste map' })).toBeNull();

    await user.click(typeKey('Music'));
    expect((await readyMapKey()).getAttribute('aria-pressed')).toBe('false');
    expect(queryMap()).toBeNull();
  });

  it('ignores and clears a view remembered by an earlier build', async () => {
    window.localStorage.setItem(LEGACY_KEY, 'map');
    mount();
    expect((await readyMapKey()).getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('goes back to the rows when the lit Music header key is tapped again', async () => {
    const { user } = mount(true);
    const key = await readyMapKey();
    await user.click(key);
    expect(await screen.findByRole('region', { name: 'Taste map' })).toBeTruthy();

    await user.click(typeKey('Music'));

    await vi.waitFor(() => expect(queryMap()).toBeNull());
    expect((await readyMapKey()).getAttribute('aria-pressed')).toBe('false');
    expect(window.location.hash).toBe('#/discover/music');
  });

  it('is on the rows after opening and closing a Music page', async () => {
    const { user } = mount(true);
    await user.click(await readyMapKey());
    expect(await screen.findByRole('region', { name: 'Taste map' })).toBeTruthy();
    const section = screen.getByRole('button', { name: 'Playlists & mixes' });

    await user.click(section);
    expect(await screen.findByText('Fake playlists page')).toBeTruthy();
    expect((await readyMapKey()).getAttribute('aria-pressed')).toBe('false');

    await user.click(section);
    await vi.waitFor(() => expect(screen.queryByText('Fake playlists page')).toBeNull());
    expect((await readyMapKey()).getAttribute('aria-pressed')).toBe('false');
    expect(queryMap()).toBeNull();
  });

  it('still opens the map when its key is tapped over an open Music page', async () => {
    const { user } = mount(true);
    await readyMapKey();
    await user.click(screen.getByRole('button', { name: 'Playlists & mixes' }));
    expect(await screen.findByText('Fake playlists page')).toBeTruthy();

    await user.click(await readyMapKey());

    expect(await screen.findByRole('region', { name: 'Taste map' })).toBeTruthy();
    expect(screen.queryByText('Fake playlists page')).toBeNull();
    expect((await readyMapKey()).getAttribute('aria-pressed')).toBe('true');
  });
});
