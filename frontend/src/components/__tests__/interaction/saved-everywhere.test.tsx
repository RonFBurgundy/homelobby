// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS, type SavedItem, type SeerrMediaDetail } from '@homelobby/shared';
import { TitleActionsRoot } from '../../../actions';
import { getDefaultDiscoverSections } from '../../../discover';
import { SavedView } from '../../views/SavedView';
import { FeaturesProvider } from '../../../features';
import type { PageContext } from '../../../pages';
import '../../../pages/builtin';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';
import { errorResponse, renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import { openViewOptions } from '../../../test/viewOptions';

const FEATURES: ReadonlySet<string> = new Set<string>([
  FEATURE_IDS.moviesTv,
  FEATURE_IDS.music,
  FEATURE_IDS.musicLibrary,
  FEATURE_IDS.books,
  FEATURE_IDS.comics,
  FEATURE_IDS.podcasts,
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

function saved(kind: string, itemId: string, title: string): SavedItem {
  return { kind, itemId, title, authors: [], coverUrl: null, savedAt: '2026-12-01T00:00:00Z' };
}

const WATCHLIST = {
  provider: { id: 'acme', label: 'Acme', synced: false },
  items: [
    {
      id: 11,
      mediaType: 'movie',
      title: 'Arrival',
      overview: '',
      releaseDate: null,
      posterUrl: null,
      voteAverage: null,
      status: 'unknown',
    },
    {
      id: 12,
      mediaType: 'tv',
      title: 'Severance',
      overview: '',
      releaseDate: null,
      posterUrl: null,
      voteAverage: null,
      status: 'unknown',
    },
  ],
  totalResults: 2,
  relink: null,
};

const SAVED = {
  items: [
    saved('vinyl', 'v-1', 'Blue Train'),
    saved('comic', 'komga:s-1', 'Saga'),
    saved('book', '42', 'Dune'),
  ],
};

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

/** The section held the way the route holds it, so every filter opens on its own page. */
function Harness(): JSX.Element {
  const [section, setSection] = useState<string | undefined>(undefined);
  return (
    <DiscoverWithTypeKeys
      active
      isAdmin={false}
      csrfToken="csrf"
      userId={7}
      availableFeatures={FEATURES}
      onNavigate={vi.fn()}
      pageContext={PAGE_CONTEXT}
      sections={getDefaultDiscoverSections()}
      initialSection={section}
      onSectionChange={(_filter, next) => setSection(next)}
      onFilterChange={() => setSection(undefined)}
    />
  );
}

/** Routes the feeds behind the page ask for and the tests do not care about answer 404. */
function mount(routes: FetchRoutes = {}) {
  const stub = stubFetch({
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/watchlist': WATCHLIST,
    'GET /api/saved': SAVED,
    'GET /api/account/music/favorite-artists': {
      configured: false,
      accountLinked: false,
      artists: [],
      onboardingDone: false,
      shareRatings: false,
      ratingServers: [],
    },
    'GET /api/taste/settings': () => errorResponse(404, 'none'),
    ...routes,
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const rendered = renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsRoot csrfToken="csrf" userId={7} isAdmin={false} navigate={vi.fn()}>
        <Harness />
      </TitleActionsRoot>
    </FeaturesProvider>,
  );
  return { ...rendered, calls: stub.calls };
}

const key = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name });

/** The eye and Refresh are the last two keys of the tool row, in that order. */
async function expectEyeBeforeRefresh(refreshName: RegExp): Promise<void> {
  await vi.waitFor(() => {
    const eye = screen.getByRole('button', { name: /^(Filters|View options|Genres)/ });
    const refresh = screen.getByRole('button', { name: refreshName });
    const row = refresh.parentElement?.parentElement;
    expect(row).toBeTruthy();
    const buttons = [...(row as HTMLElement).querySelectorAll('button')];
    expect(buttons.indexOf(refresh as HTMLButtonElement)).toBe(buttons.length - 1);
    expect(buttons.indexOf(eye as HTMLButtonElement)).toBe(buttons.length - 2);
  });
}

async function openSaved(user: UserEvent): Promise<void> {
  await user.click(key('Saved'));
  await screen.findByRole('region', { name: 'Saved books' });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('All tool row', () => {
  it('puts the eye directly before Refresh, with Customize rows inside it', async () => {
    const { user } = mount();
    await expectEyeBeforeRefresh(/^Refresh discover feed$/);
    expect(screen.queryByRole('button', { name: 'Customize Discover rows' })).toBeNull();

    await user.click(key(/^Filters/));
    const popover = screen.getByRole('dialog', { name: 'Filters' });
    await user.click(within(popover).getByRole('button', { name: 'Customize rows…' }));

    const modal = await screen.findByRole('dialog', { name: 'Customize Discover rows' });
    expect(modal).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull();
  });
});

describe('All → Saved', () => {
  it('shows one row per saved kind, unknown kinds included, in type order', async () => {
    const { user, calls } = mount();
    await openSaved(user);

    expect(screen.getAllByRole('region').map((row) => row.getAttribute('aria-label'))).toEqual([
      'Movies watchlist',
      'TV watchlist',
      'Saved books',
      'Saved comics',
      'Saved vinyls',
    ]);
    expect(within(screen.getByRole('region', { name: 'Saved vinyls' })).getByRole('button', {
      name: /Blue Train/,
    })).toBeTruthy();
    expect(key('Saved').getAttribute('aria-pressed')).toBe('true');
    expect(calls.some((c) => c.method === 'GET' && c.path === '/api/saved')).toBe(true);
    await expectEyeBeforeRefresh(/^Refresh saved$/);
  });

  it('opens the title window from a card', async () => {
    const { user, calls } = mount({ 'GET /api/requests/media/detail/movie/11': ARRIVAL_DETAIL });
    await openSaved(user);

    await user.click(await screen.findByRole('button', { name: 'Arrival' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByRole('heading', { level: 3, name: 'Arrival' }),
    ).toBeTruthy();
    expect(
      calls.some((c) => c.method === 'GET' && c.path === '/api/requests/media/detail/movie/11'),
    ).toBe(true);
  });

  it('narrows to one kind from the eye and refreshes from the top key', async () => {
    const { user, calls } = mount();
    await openSaved(user);

    await user.click(key(/^Filters/));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('button', {
        name: 'Comics',
      }),
    );
    await user.keyboard('{Escape}');
    expect(screen.getAllByRole('region').map((row) => row.getAttribute('aria-label'))).toEqual([
      'Saved comics',
    ]);

    const fetches = (): number => calls.filter((c) => c.path === '/api/saved').length;
    const before = fetches();
    await user.click(key('Refresh saved'));
    await vi.waitFor(() => expect(fetches()).toBeGreaterThan(before));
  });

  it.each([
    ['Movies watchlist', '#/discover/movies/watchlist'],
    ['TV watchlist', '#/discover/tv/watchlist'],
    ['Saved books', '#/discover/books/saved'],
    ['Saved comics', '#/discover/comics/saved'],
  ])('See all on %s goes to %s', async (row, hash) => {
    const { user } = mount();
    await openSaved(user);
    await user.click(
      within(screen.getByRole('region', { name: row })).getByRole('button', {
        name: `See all — ${row}`,
      }),
    );
    expect(window.location.hash).toBe(hash);
  });

  it('keeps movies and TV apart, and has a row only for a type with items', async () => {
    const { user } = mount();
    await openSaved(user);
    expect(screen.queryByRole('region', { name: 'TV watchlist' })).toBeTruthy();
    cleanup();

    const movieOnly = mount({
      'GET /api/watchlist': { ...WATCHLIST, items: WATCHLIST.items.slice(0, 1), totalResults: 1 },
    });
    await openSaved(movieOnly.user);
    expect(
      within(screen.getByRole('region', { name: 'Movies watchlist' })).getByRole('button', {
        name: 'Arrival',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'TV watchlist' })).toBeNull();
  });

  it('reports a failed load and recovers from Refresh', async () => {
    let fail = true;
    stubFetch({
      'GET /api/saved': () => (fail ? errorResponse(500, 'boom') : SAVED),
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user } = renderWithProviders(
      <SavedView userId={7} csrfToken="csrf" availableFeatures={new Set()} />,
    );
    expect((await screen.findByRole('alert')).textContent).toBeTruthy();

    fail = false;
    await user.click(key('Refresh saved'));
    expect(await screen.findByRole('region', { name: 'Saved books' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when nothing is saved', async () => {
    const { user } = mount({
      'GET /api/watchlist': { ...WATCHLIST, items: [], totalResults: 0 },
      'GET /api/saved': { items: [] },
    });
    await user.click(key('Saved'));
    expect(
      await screen.findByText('Nothing saved yet. Use Save or Watchlist on any title.'),
    ).toBeTruthy();
  });
});

describe('Comics and Podcasts collect keys', () => {
  it.each([
    ['Comics', 'Saved comics', /Saga/, '/api/comics'],
    ['Podcasts', 'Saved podcasts', /Deep Dive/, '/api/podcasts'],
  ])('%s opens in Saved mode', async (type, label, title) => {
    const { user } = mount({
      'GET /api/saved': {
        items: [...SAVED.items, saved('podcast', 'audiobookshelf:p-1', 'Deep Dive')],
      },
    });
    await user.click(typeKey(type));
    await user.click(key(label));

    expect(await screen.findByRole('button', { name: title })).toBeTruthy();
    const popover = await openViewOptions(user);
    expect(
      within(popover).getByRole('button', { name: 'Saved (1)' }).getAttribute('aria-pressed'),
    ).toBe('true');
    await user.keyboard('{Escape}');
    await expectEyeBeforeRefresh(new RegExp(`^Refresh ${type.toLowerCase()}$`));
  });
});

describe('Eye beside Refresh on other types', () => {
  const books = {
    configured: true,
    items: [],
    total: 0,
    page: 1,
    pageSize: 24,
    hasMore: false,
  };

  it('holds on the Movies feed with its genre eye', async () => {
    const { user } = mount({
      'GET /api/requests/media/genres/movie': {
        configured: true,
        mediaType: 'movie',
        genres: [{ id: 18, name: 'Drama' }],
      },
    });
    await user.click(typeKey('Movies'));
    await expectEyeBeforeRefresh(/^Refresh discover feed$/);
  });

  it('holds on the Books library page', async () => {
    const { user } = mount({ 'GET /api/books': books });
    await user.click(typeKey('Books'));
    await user.click(key('Books library'));
    await expectEyeBeforeRefresh(/^Refresh eBooks$/);
  });

  it('holds on the Music library page', async () => {
    const { user } = mount();
    await user.click(typeKey('Music'));
    await user.click(key('Music library'));
    await expectEyeBeforeRefresh(/^Refresh music library$/);
  });

  it('holds on the Movies watchlist page, which has no eye of its own', async () => {
    const { user } = mount();
    await user.click(typeKey('Movies'));
    await user.click(key('Watchlist'));
    expect(await screen.findByRole('button', { name: 'Refresh watchlist' })).toBeTruthy();
  });
});
