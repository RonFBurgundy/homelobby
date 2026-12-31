// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS, type SeerrMediaDetail, type SeerrMediaItem } from '@homelobby/shared';
import { TitleActionsRoot } from '../../../actions';
import { getDefaultDiscoverSections } from '../../../discover';
import { FeaturesProvider } from '../../../features';
import type { PageContext } from '../../../pages';
import '../../../pages/builtin';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';
import { errorResponse, renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import { openViewOptions } from '../../../test/viewOptions';

const FEATURES: ReadonlySet<string> = new Set<string>([
  FEATURE_IDS.moviesTv,
  FEATURE_IDS.audiobooks,
]);

const PAGE_CONTEXT: PageContext = {
  user: { id: 7, username: 'sam', role: 'user' },
  isAdmin: false,
  csrfToken: 'csrf',
  availableFeatures: FEATURES,
  featureKey: 'k',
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
};

function media(id: number, mediaType: 'movie' | 'tv', title: string): SeerrMediaItem {
  return {
    id,
    mediaType,
    title,
    overview: '',
    releaseDate: null,
    posterUrl: null,
    voteAverage: null,
    status: 'unknown',
  };
}

function watchlist(items: readonly SeerrMediaItem[]) {
  return {
    provider: { id: 'acme', label: 'Acme', synced: false },
    items,
    totalResults: items.length,
    relink: null,
  };
}

const MIXED = watchlist([media(11, 'movie', 'Arrival'), media(22, 'tv', 'Severance')]);

const ARRIVAL_DETAIL: SeerrMediaDetail = {
  id: 11,
  mediaType: 'movie',
  mediaDbId: null,
  title: 'Arrival',
  tagline: null,
  overview: 'A linguist meets visitors.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '2016-11-11',
  runtime: 116,
  voteAverage: 7.6,
  genres: ['Sci-Fi'],
  status: 'unknown',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
};

function mount(routes: FetchRoutes = {}) {
  const stub = stubFetch({
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/watchlist': MIXED,
    ...routes,
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const rendered = renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsRoot csrfToken="csrf" userId={7} isAdmin={false} navigate={vi.fn()}>
        <DiscoverWithTypeKeys
          active
          isAdmin={false}
          csrfToken="csrf"
          userId={7}
          availableFeatures={FEATURES}
          onNavigate={vi.fn()}
          pageContext={PAGE_CONTEXT}
          sections={getDefaultDiscoverSections()}
        />
      </TitleActionsRoot>
    </FeaturesProvider>,
  );
  return { ...rendered, calls: stub.calls };
}

const key = (name: string): HTMLElement => screen.getByRole('button', { name });
const card = (name: string): HTMLElement | null => screen.queryByRole('button', { name });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Saved audiobooks section', () => {
  it('opens the Saved view with the saved items', async () => {
    const { user, calls } = mount({
      'GET /api/saved': {
        items: [
          {
            kind: 'audiobook',
            itemId: 'ab-1',
            title: 'The Long Listen',
            authors: ['A. Writer'],
            coverUrl: null,
            savedAt: '2026-12-01T00:00:00Z',
          },
        ],
      },
    });
    await user.click(typeKey('Audiobooks'));
    await user.click(key('Saved audiobooks'));

    expect(await screen.findByRole('button', { name: /The Long Listen/ })).toBeTruthy();
    expect(key('Saved audiobooks').getAttribute('aria-pressed')).toBe('true');
    expect(calls.some((c) => c.method === 'GET' && c.path.startsWith('/api/saved'))).toBe(true);
    const popover = await openViewOptions(user);
    expect(
      within(popover).getByRole('button', { name: 'Saved (1)' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });
});

describe('Watchlist section', () => {
  it('shows only movies on Movies and opens the movie window from a card', async () => {
    const { user, calls } = mount({
      'GET /api/requests/media/detail/movie/11': ARRIVAL_DETAIL,
    });
    await user.click(typeKey('Movies'));
    await user.click(key('Watchlist'));

    expect(await screen.findByRole('button', { name: 'Refresh watchlist' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Arrival' })).toBeTruthy();
    expect(card('Severance')).toBeNull();

    await user.click(key('Arrival'));
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByRole('heading', { level: 3, name: 'Arrival' }),
    ).toBeTruthy();
    // The window came from the app's title host; closing it returns to the watchlist.
    await user.click(within(dialog).getByRole('button', { name: /^Close/i }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(key('Arrival')).toBeTruthy();
    expect(
      calls.some((c) => c.method === 'GET' && c.path === '/api/requests/media/detail/movie/11'),
    ).toBe(true);
  });

  it('shows only shows on TV, and Refresh asks for the watchlist again', async () => {
    const { user, calls } = mount();
    await user.click(typeKey('TV'));
    await user.click(key('Watchlist'));

    expect(await screen.findByRole('button', { name: 'Severance' })).toBeTruthy();
    expect(card('Arrival')).toBeNull();

    const fetches = (): number =>
      calls.filter((c) => c.method === 'GET' && c.path === '/api/watchlist').length;
    const before = fetches();
    await user.click(key('Refresh watchlist'));
    await vi.waitFor(() => expect(fetches()).toBe(before + 1));
  });

  it('says so when nothing of this type is on the watchlist', async () => {
    const { user } = mount({ 'GET /api/watchlist': watchlist([media(22, 'tv', 'Severance')]) });
    await user.click(typeKey('Movies'));
    await user.click(key('Watchlist'));
    expect(
      await screen.findByText(
        'Nothing on your watchlist yet. Use Watchlist on any movie or show.',
      ),
    ).toBeTruthy();
  });

  it('reports a failed load and recovers on Refresh', async () => {
    let fail = true;
    const { user } = mount({
      'GET /api/watchlist': () => (fail ? errorResponse(500, 'boom') : MIXED),
    });
    await user.click(typeKey('Movies'));
    await user.click(key('Watchlist'));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not load your watchlist.',
    );

    fail = false;
    await user.click(key('Refresh watchlist'));
    expect(await screen.findByRole('button', { name: 'Arrival' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers Sign in again when the watchlist link needs renewing', async () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign },
    });
    const { user, calls } = mount({
      'GET /api/watchlist': { ...MIXED, relink: { id: 'acme', label: 'Acme' } },
      'POST /api/auth/logout': { ok: true },
    });
    await user.click(typeKey('Movies'));
    await user.click(key('Watchlist'));
    await user.click(await screen.findByRole('button', { name: 'Sign in again' }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/auth/logout')).toBe(true);
  });
});
