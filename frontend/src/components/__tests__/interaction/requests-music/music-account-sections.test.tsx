// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TrackseerrConcertShow } from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { FavoriteArtistsSection } from '../../../music/FavoriteArtistsSection';
import { ListeningHistorySection } from '../../../music/ListeningHistorySection';
import { TrackseerrConcertsTab } from '../../../views/requests/TrackseerrConcertsTab';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('FavoriteArtistsSection', () => {
  it('Edit favourite artists opens the picker and Cancel closes it', async () => {
    stubFetch({
      'GET /api/account/music/favorite-artists': {
        configured: true,
        accountLinked: true,
        artists: [{ name: 'Air', deezerId: '1', imageUrl: '', rating: 4 }],
        onboardingDone: true,
        shareRatings: false,
        ratingServers: [],
      },
      'GET /api/account/music/favorite-artists/suggestions': { items: [] },
      'GET /api/taste/sources': { sources: [] },
    });
    const { user } = renderWithProviders(<FavoriteArtistsSection csrfToken="csrf-1" />);
    await screen.findByText('Air');

    await user.click(screen.getByRole('button', { name: 'Edit favourite artists' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Remove Air' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('FavoriteArtistsSection rating and removing', () => {
  const GET = 'GET /api/account/music/favorite-artists';
  const PUT = 'PUT /api/account/music/favorite-artists';
  const air = { name: 'Air', deezerId: '1', imageUrl: '', rating: 5 };
  const beck = { name: 'Beck', deezerId: '2', imageUrl: '', rating: 4 };
  const response = (artists: readonly (typeof air)[]) => ({
    configured: true,
    accountLinked: true,
    artists,
    onboardingDone: true,
    shareRatings: true,
    ratingServers: [],
  });
  const star = (name: string, n: number) =>
    screen.getByRole<HTMLButtonElement>('button', {
      name: `Rate ${name} ${n} ${n === 1 ? 'star' : 'stars'}`,
    });
  const remove = (name: string) =>
    screen.getByRole<HTMLButtonElement>('button', { name: `Remove ${name}` });
  const puts = (calls: ReturnType<typeof stubFetch>['calls']) =>
    calls.filter((c) => c.method === 'PUT').map((c) => JSON.parse(String(c.init?.body)) as unknown);
  const render = () => renderWithProviders(<FavoriteArtistsSection csrfToken="csrf-1" />);

  it('clicking a star saves the whole list once and blocks further clicks while saving', async () => {
    let release: (value: unknown) => void = () => undefined;
    const { calls } = stubFetch({
      [GET]: response([air, beck]),
      [PUT]: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    const { user } = render();
    await screen.findByText('Air');

    await user.click(star('Air', 3));

    expect(star('Air', 3).getAttribute('aria-pressed')).toBe('true');
    expect(star('Air', 5).getAttribute('aria-pressed')).toBe('false');
    expect(star('Beck', 2).disabled).toBe(true);
    expect(remove('Air').disabled).toBe(true);
    release(response([{ ...air, rating: 3 }, beck]));
    await waitFor(() => expect(star('Air', 3).disabled).toBe(false));
    expect(star('Air', 3).getAttribute('aria-pressed')).toBe('true');
    expect(puts(calls)).toEqual([{ artists: [{ ...air, rating: 3 }, beck] }]);
  });

  it('a failed save rolls the stars back and shows a toast', async () => {
    stubFetch({ [GET]: response([air, beck]), [PUT]: () => errorResponse(502, 'upstream down') });
    const { user } = render();
    await screen.findByText('Air');

    await user.click(star('Air', 2));

    expect(await screen.findByText(/upstream down/)).toBeTruthy();
    expect(star('Air', 5).getAttribute('aria-pressed')).toBe('true');
    expect(star('Air', 2).getAttribute('aria-pressed')).toBe('false');
    expect(star('Air', 2).disabled).toBe(false);
  });

  it('Remove saves the list without that artist, and the last one cannot be removed', async () => {
    const { calls } = stubFetch({ [GET]: response([air, beck]), [PUT]: response([beck]) });
    const { user } = render();
    await screen.findByText('Air');

    await user.click(remove('Air'));

    await waitFor(() => expect(screen.queryByText('Air')).toBeNull());
    expect(puts(calls)).toEqual([{ artists: [beck] }]);
    expect(remove('Beck').disabled).toBe(true);
    expect(remove('Beck').title).toBe('Keep at least one artist');
    expect(star('Beck', 1).disabled).toBe(false);
  });
});

describe('ListeningHistorySection', () => {
  const listen = (id: string, title: string) => ({
    id,
    artist: 'Air',
    title,
    album: null,
    playedAt: '2026-01-01T00:00:00Z',
    source: 'plex',
    lastfmStatus: 'skipped',
    listenbrainzStatus: 'skipped',
  });

  it('Load more appends the next page', async () => {
    const { calls } = stubFetch({
      'GET /api/account/music/listens?limit=20&offset=0': {
        configured: true,
        items: [listen('1', 'First')],
        hasMore: true,
      },
      'GET /api/account/music/listens?limit=20&offset=1': {
        configured: true,
        items: [listen('2', 'Second')],
        hasMore: false,
      },
    });
    const { user } = renderWithProviders(<ListeningHistorySection />);
    await screen.findByText('First');

    await user.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Second')).toBeTruthy();
    expect(screen.getByText('First')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(calls).toHaveLength(2);
  });
});

describe('TrackseerrConcertsTab', () => {
  const show: TrackseerrConcertShow = {
    id: 'ev1',
    name: 'Air live',
    artistName: 'Air',
    localDate: '2026-05-01',
    startsAt: null,
    venueName: 'Hall',
    city: 'Paris',
    region: null,
    countryCode: 'FR',
    distanceKm: 3,
    ticketUrl: null,
    imageUrl: null,
    saved: false,
  };

  it('saves a show, removes it again, and Refresh reloads', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/music/concerts/near-me': {
        configured: true,
        locationConfigured: true,
        items: [show],
      },
      'GET /api/requests/music/concerts/saved': { configured: true, items: [] },
      'PUT /api/requests/music/concerts/saved/ev1': { ok: true },
      'DELETE /api/requests/music/concerts/saved/ev1': { ok: true },
    });
    const { user } = renderWithProviders(
      <TrackseerrConcertsTab active csrfToken="csrf-1" userId={7} />,
    );
    const saved = () => screen.getByRole('region', { name: 'Saved shows' });

    await user.click(await screen.findByRole('button', { name: 'Save Air live' }));
    expect(await screen.findByText('Show saved.')).toBeTruthy();
    expect(within(saved()).getByText('Air live')).toBeTruthy();

    await user.click(within(saved()).getByRole('button', { name: 'Unsave Air live' }));
    expect(await screen.findByText('Removed from saved shows.')).toBeTruthy();
    expect(within(saved()).queryByText('Air live')).toBeNull();
    expect(calls.filter((c) => c.method !== 'GET').map((c) => c.method)).toEqual(['PUT', 'DELETE']);

    const loads = () => calls.filter((c) => c.path.endsWith('near-me')).length;
    const before = loads();
    await user.click(screen.getByRole('button', { name: 'Refresh concerts' }));
    expect(loads()).toBe(before + 1);
  });

  it('a missing location offers the account page', async () => {
    stubFetch({
      'GET /api/requests/music/concerts/near-me': {
        configured: true,
        locationConfigured: false,
        items: [],
      },
      'GET /api/requests/music/concerts/saved': { configured: true, items: [] },
    });
    const onOpenAccount = vi.fn();
    const { user } = renderWithProviders(
      <TrackseerrConcertsTab active csrfToken="csrf-1" userId={7} onOpenAccount={onOpenAccount} />,
    );
    await user.click(await screen.findByRole('button', { name: /Open Account/ }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);
  });
});
