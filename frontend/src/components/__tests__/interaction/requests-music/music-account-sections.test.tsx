// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TrackseerrConcertShow } from '@homelobby/shared';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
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
