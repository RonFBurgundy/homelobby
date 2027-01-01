// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS, type FavoriteArtistsResponse, type TasteSettings } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import '../../../pages/builtin';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import { useSavedFavouritesRows } from '../../music/savedFavouritesRows';
import { favoriteArtistsStore } from '../../music/favoriteArtistsStore';
import { SavedView } from '../../views/SavedView';
import { listSavedRowSources, registerSavedRowSource } from '../../views/saved/savedRowSources';

const FEATURES: ReadonlySet<string> = new Set<string>([FEATURE_IDS.music, FEATURE_IDS.books]);
const FAV = '/api/account/music/favorite-artists';

const FAVOURITES: FavoriteArtistsResponse = {
  configured: true,
  accountLinked: true,
  artists: [
    { name: 'Slowdive', deezerId: '123', imageUrl: '', rating: 5 },
    { name: 'Ride', deezerId: '456', imageUrl: '', rating: 5 },
  ],
  onboardingDone: true,
  shareRatings: false,
  ratingServers: [],
};

const SETTINGS: TasteSettings = {
  likedGenres: ['shoegaze'],
  hiddenGenres: [],
  moreArtists: [],
  hiddenArtists: [],
  suggestedGenres: [],
};

const openDetail = vi.fn();
const releases: Array<() => void> = [];

function mount(routes: FetchRoutes = {}, features: ReadonlySet<string> = FEATURES) {
  const stub = stubFetch({
    'GET /api/saved': {
      items: [
        {
          kind: 'book',
          itemId: '42',
          title: 'Dune',
          authors: [],
          coverUrl: null,
          savedAt: '2026-12-01T00:00:00Z',
        },
      ],
    },
    [`GET ${FAV}`]: FAVOURITES,
    'GET /api/taste/settings': SETTINGS,
    [`PUT ${FAV}`]: { ...FAVOURITES, artists: FAVOURITES.artists.slice(1) },
    ...routes,
  });
  const view = renderWithProviders(
    <TitleActionsProvider
      csrfToken="csrf"
      userId={7}
      isAdmin={false}
      navigate={vi.fn()}
      openDetail={openDetail}
      initialQuotas={[]}
      initialIssueProviders={[]}
    >
      <SavedView userId={7} csrfToken="csrf" availableFeatures={features} />
    </TitleActionsProvider>,
  );
  return { ...view, calls: stub.calls };
}

const rowNames = (): Array<string | null> =>
  screen.getAllByRole('region').map((row) => row.getAttribute('aria-label'));

function registerFake(id: string, feature: string, title: string): void {
  releases.push(
    registerSavedRowSource({
      id,
      order: 20,
      requiresAnyFeature: [feature],
      useRows: () => ({
        rows: [
          {
            id: `${id}-row`,
            label: title,
            title,
            density: 'square',
            cards: [<span key="one">{title} card</span>],
          },
        ],
        loading: false,
        error: null,
      }),
    }),
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  favoriteArtistsStore.reset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  for (const release of releases.splice(0)) release();
  openDetail.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('All → Saved favourites rows', () => {
  it('shows favourite artists and genres after the saved kinds', async () => {
    expect(listSavedRowSources(FEATURES).map((source) => source.useRows)).toEqual([
      useSavedFavouritesRows,
    ]);
    mount();
    await screen.findByRole('region', { name: 'Favourite genres' });
    expect(rowNames()).toEqual(['Saved books', 'Favourite artists', 'Favourite genres']);
  });

  it('opens the artist window and removes a favourite from the row', async () => {
    const { user, calls } = mount();
    const row = await screen.findByRole('region', { name: 'Favourite artists' });
    await user.click(within(row).getByRole('button', { name: 'Slowdive' }));
    expect(openDetail.mock.calls[0]?.[0]).toEqual({
      provider: 'trackseerr',
      kind: 'artist',
      id: '123',
    });

    await user.click(
      within(row).getByRole('button', { name: 'Remove Slowdive from favourites' }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Slowdive' })).toBeNull());
    expect(calls.filter((c) => c.method === 'PUT' && c.path === FAV)).toHaveLength(1);
  });

  it('goes to Music › Saved from See all and from a genre', async () => {
    const { user } = mount();
    const row = await screen.findByRole('region', { name: 'Favourite artists' });
    await user.click(within(row).getByRole('button', { name: 'See all — Favourite artists' }));
    expect(window.location.hash).toBe('#/discover/music/saved');

    window.history.replaceState(null, '', '/');
    await user.click(await screen.findByRole('button', { name: 'shoegaze' }));
    expect(window.location.hash).toBe('#/discover/music/saved');
  });

  it('lists the row in the Show filter and narrows to it', async () => {
    const { user } = mount();
    await screen.findByRole('region', { name: 'Favourite genres' });
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('button', {
        name: 'Favourite artists',
      }),
    );
    expect(rowNames().filter((name) => name !== 'Filters')).toContain('Favourite artists');
    expect(screen.queryByRole('region', { name: 'Saved books' })).toBeNull();
  });

  it('adds a second registered source with no change to the view', async () => {
    registerFake('fakefav', FEATURE_IDS.books, 'Favourite widgets');
    mount();
    await screen.findByRole('region', { name: 'Favourite genres' });
    expect(rowNames()).toEqual([
      'Saved books',
      'Favourite artists',
      'Favourite genres',
      'Favourite widgets',
    ]);
    expect(screen.getByText('Favourite widgets card')).toBeTruthy();
  });

  it('adds nothing for a source whose feature is unavailable', async () => {
    registerFake('fakefav', FEATURE_IDS.comics, 'Favourite widgets');
    const { calls } = mount({}, new Set<string>([FEATURE_IDS.books]));
    await screen.findByRole('region', { name: 'Saved books' });
    expect(rowNames()).toEqual(['Saved books']);
    expect(calls.some((c) => c.path === FAV)).toBe(false);
  });

  it.each([
    ['not set up for this account', { configured: false, accountLinked: false }],
    ['missing its account', { configured: true, accountLinked: false }],
  ])('leaves the rows out with no message when TrackSeerr is %s', async (_name, state) => {
    mount({ [`GET ${FAV}`]: { ...FAVOURITES, ...state, artists: [] } });
    await screen.findByRole('region', { name: 'Saved books' });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(rowNames()).toEqual(['Saved books']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/TrackSeerr/)).toBeNull();
  });
});
