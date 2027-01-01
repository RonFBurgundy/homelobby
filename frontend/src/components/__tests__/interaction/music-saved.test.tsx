// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type FavoriteArtistsResponse,
  type MusicDiscoveryItem,
  type TasteSettings,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import type { PageContext } from '../../../pages';
import {
  errorResponse,
  renderWithProviders,
  stubFetch,
  type FetchCall,
  type FetchRoutes,
} from '../../../test/dom';
import { favouriteArtistCards } from '../../music/favouriteArtistCards';
import { favoriteArtistsStore } from '../../music/favoriteArtistsStore';
import { MusicSavedView } from '../../music/MusicSavedView';

const FEATURES: ReadonlySet<string> = new Set<string>([FEATURE_IDS.music]);
const FAV = '/api/account/music/favorite-artists';

const favourites = (
  artists: ReadonlyArray<readonly [string, string]>,
  configured = true,
): FavoriteArtistsResponse => ({
  configured,
  accountLinked: true,
  artists: artists.map(([name, deezerId]) => ({ name, deezerId, imageUrl: '', rating: 4 })),
  onboardingDone: true,
  shareRatings: false,
  ratingServers: [],
});

const SETTINGS: TasteSettings = {
  likedGenres: ['shoegaze'],
  hiddenGenres: [],
  moreArtists: [],
  hiddenArtists: [],
  suggestedGenres: [],
};

const TWO = favourites([
  ['Slowdive', '123'],
  ['Ride', '456'],
]);

const navigate = vi.fn();
const openDetail = vi.fn();

function context(features: ReadonlySet<string> = FEATURES): PageContext {
  return {
    user: { id: 7, username: 'sam', role: 'user' },
    isAdmin: false,
    csrfToken: 'csrf-f',
    availableFeatures: features,
    featureKey: 'k',
    navigate,
    refreshFeatures: vi.fn(),
    refreshAppInfo: vi.fn(),
    filter: 'music',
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
}

function mount(routes: FetchRoutes = {}, features: ReadonlySet<string> = FEATURES) {
  const stub = stubFetch({
    [`GET ${FAV}`]: TWO,
    'GET /api/taste/settings': SETTINGS,
    [`PUT ${FAV}`]: (init: RequestInit | undefined) => {
      const body = JSON.parse(String(init?.body)) as {
        artists: Array<{ name: string; deezerId: string }>;
      };
      return favourites(body.artists.map((a) => [a.name, a.deezerId] as const));
    },
    ...routes,
  });
  const view = renderWithProviders(
    <TitleActionsProvider
      csrfToken="csrf-f"
      userId={7}
      isAdmin={false}
      navigate={vi.fn()}
      openDetail={openDetail}
      initialSavedItems={[]}
      initialQuotas={[]}
      initialIssueProviders={[]}
    >
      <MusicSavedView ctx={context(features)} />
    </TitleActionsProvider>,
  );
  return { ...view, calls: stub.calls };
}

const card = (name: string): Promise<HTMLElement> => screen.findByRole('button', { name });
const unlike = (name: string): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', { name: `Remove ${name} from favourites` });
const puts = (calls: FetchCall[]): FetchCall[] => calls.filter((c) => c.method === 'PUT');

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  favoriteArtistsStore.reset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  navigate.mockReset();
  openDetail.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Music › Saved', () => {
  it('shows favourite artists and liked genres', async () => {
    mount();
    expect(await card('Slowdive')).toBeTruthy();
    expect(await card('Ride')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Favourite genres' })).toBeTruthy();
    const liked = await screen.findByRole('region', { name: 'Liked genres' });
    expect(within(liked).getByText('shoegaze')).toBeTruthy();
  });

  it('opens the artist window from a card without leaving the page', async () => {
    const { user } = mount();
    await user.click(await card('Slowdive'));
    expect(openDetail).toHaveBeenCalledTimes(1);
    expect(openDetail.mock.calls[0]?.[0]).toEqual({
      provider: 'trackseerr',
      kind: 'artist',
      id: '123',
    });
    expect(window.location.hash).toBe('');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('finds an artist with no catalogue id by exact name, else says so', async () => {
    const hit: MusicDiscoveryItem = {
      id: '999',
      itemType: 'artist',
      title: 'Lush',
      artist: 'Lush',
      album: null,
      coverUrl: null,
      releaseDate: null,
      status: null,
      requestStatus: null,
    };
    const { user } = mount({
      [`GET ${FAV}`]: favourites([
        ['Lush', ''],
        ['Nobody', ''],
      ]),
      'GET /api/requests/music/search?q=Lush': {
        configured: true,
        query: 'Lush',
        artists: [{ ...hit, id: '1', title: 'Lushness' }, hit],
        albums: [],
        tracks: [],
      },
      'GET /api/requests/music/search?q=Nobody': {
        configured: true,
        query: 'Nobody',
        artists: [],
        albums: [],
        tracks: [],
      },
    });
    await user.click(await card('Lush'));
    await waitFor(() => expect(openDetail).toHaveBeenCalledTimes(1));
    expect(openDetail.mock.calls[0]?.[0]).toMatchObject({ kind: 'artist', id: '999' });

    await user.click(await card('Nobody'));
    expect(await screen.findByText('Could not open Nobody')).toBeTruthy();
    expect(openDetail).toHaveBeenCalledTimes(1);
  });

  it('removes a favourite with one save, then keeps the last one', async () => {
    const { user, calls } = mount();
    await card('Slowdive');
    await user.click(unlike('Slowdive'));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Slowdive' })).toBeNull());
    expect(puts(calls)).toHaveLength(1);
    expect(puts(calls)[0]?.path).toBe(FAV);
    const body = JSON.parse(String(puts(calls)[0]?.init?.body)) as {
      artists: Array<{ name: string }>;
    };
    expect(body.artists.map((a) => a.name)).toEqual(['Ride']);
    expect(new Headers(puts(calls)[0]?.init?.headers).get('X-CSRF-Token')).toBe('csrf-f');

    expect(unlike('Ride').disabled).toBe(true);
    expect(unlike('Ride').title).toBe('Keep at least one favourite artist');
    await user.click(unlike('Ride'));
    expect(puts(calls)).toHaveLength(1);
  });

  it('keeps the card and reports a failed save', async () => {
    const { user } = mount({ [`PUT ${FAV}`]: () => errorResponse(500, 'save exploded') });
    await card('Slowdive');
    await user.click(unlike('Slowdive'));
    expect(await screen.findByText('save exploded')).toBeTruthy();
    expect(await card('Slowdive')).toBeTruthy();
    await waitFor(() => expect(unlike('Slowdive').disabled).toBe(false));
  });

  it('cannot remove a favourite without a session', async () => {
    const onOpen = vi.fn();
    const { user } = renderWithProviders(
      <>
        {favouriteArtistCards({
          artists: TWO.artists,
          userId: 7,
          csrfToken: null,
          busy: false,
          openDetail: onOpen,
        })}
      </>,
    );
    expect(unlike('Slowdive').disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Ride' }));
    expect(onOpen).toHaveBeenCalledWith({ provider: 'trackseerr', kind: 'artist', id: '456' });
  });

  it('opens the artist picker from Add artists', async () => {
    const { user } = mount({
      [`GET ${FAV}/suggestions`]: { items: [] },
      'GET /api/taste/sources': { sources: [] },
    });
    await card('Slowdive');
    await user.click(screen.getByRole('button', { name: 'Add artists' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('links to the full taste settings', async () => {
    const { user } = mount();
    await card('Slowdive');
    await user.click(screen.getByRole('button', { name: 'More taste settings' }));
    expect(navigate).toHaveBeenCalledWith('account:music');
  });

  it('shows a load error with Retry', async () => {
    let fail = true;
    const { user } = mount({
      [`GET ${FAV}`]: () => (fail ? errorResponse(502, 'TrackSeerr is down') : TWO),
    });
    expect(await screen.findByText('TrackSeerr is down')).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await card('Slowdive')).toBeTruthy();
    expect(screen.queryByText('TrackSeerr is down')).toBeNull();
  });

  const UNLINKED = "Your account isn't linked to TrackSeerr yet. Ask the server admin to add you.";
  const FEATURE_OFF = 'Favourites need TrackSeerr connected to this server.';

  async function expectNoFiltersEye(user: UserEvent): Promise<void> {
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const popover = screen.getByRole('dialog', { name: 'Filters' });
    expect(within(popover).getByText('Saved music has no filters.')).toBeTruthy();
    await user.keyboard('{Escape}');
  }

  it('keeps the eye while loading and once loaded', async () => {
    let answer: (value: FavoriteArtistsResponse) => void = () => undefined;
    const { user } = mount({
      [`GET ${FAV}`]: () =>
        new Promise<FavoriteArtistsResponse>((resolve) => {
          answer = resolve;
        }),
    });
    expect(screen.getByRole('status', { name: 'Loading favourite artists' })).toBeTruthy();
    await expectNoFiltersEye(user);

    answer(TWO);
    expect(await card('Slowdive')).toBeTruthy();
    await expectNoFiltersEye(user);
    expect(screen.getByRole('button', { name: 'Refresh saved music' })).toBeTruthy();
  });

  it.each([
    ['not set up for this account', { ...favourites([], false), accountLinked: false }],
    ['missing its account', { ...favourites([]), accountLinked: false }],
  ])('explains an unlinked account when it is %s', async (_name, response) => {
    const { user } = mount({ [`GET ${FAV}`]: response });
    expect(await screen.findByText(UNLINKED)).toBeTruthy();
    expect(screen.queryByText(FEATURE_OFF)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add artists' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More taste settings' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Favourite genres' })).toBeNull();
    await expectNoFiltersEye(user);
  });

  it('says TrackSeerr is needed, and asks nothing, without the music feature', async () => {
    const { user, calls } = mount({}, new Set<string>());
    expect(screen.getByText(FEATURE_OFF)).toBeTruthy();
    expect(screen.queryByText(UNLINKED)).toBeNull();
    expect(calls.filter((c) => c.path === FAV)).toHaveLength(0);
    await expectNoFiltersEye(user);
  });
});
