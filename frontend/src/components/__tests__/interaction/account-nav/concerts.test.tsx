// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  TrackseerrConcertLocation,
  TrackseerrConcertShow,
  TrackseerrPlaceSuggestion,
} from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { MusicConcertsTab } from '../../../views/account/MusicConcertsTab';
import { TrackseerrConcertsTab } from '../../../views/requests/TrackseerrConcertsTab';

const AUSTIN_SUGGESTION: TrackseerrPlaceSuggestion = {
  label: 'Austin, TX, US',
  city: 'Austin',
  region: 'TX',
  countryCode: 'US',
  latitude: 30.2672,
  longitude: -97.7431,
};

const PORTLAND_SUGGESTION: TrackseerrPlaceSuggestion = {
  label: 'Portland, OR, US',
  city: 'Portland',
  region: 'OR',
  countryCode: 'US',
  latitude: 45.5152,
  longitude: -122.6784,
};

const SAVED_LOCATION: TrackseerrConcertLocation = {
  ...AUSTIN_SUGGESTION,
  radiusKm: 100,
};

const BASE_ACCOUNT_DATA = {
  requiresUserAuth: false,
  accountLinked: true,
  username: 'alice',
  role: 'user',
  quota: null,
  autoApprove: null,
  scrobbles: null,
  location: null,
};

const SHOW_NEARBY: TrackseerrConcertShow = {
  id: 'evt-101',
  name: 'Beck Live at Moody',
  artistName: 'Beck',
  localDate: '2027-05-12',
  startsAt: null,
  venueName: 'Moody Theater',
  city: 'Austin',
  region: 'TX',
  countryCode: 'US',
  distanceKm: 4.5,
  ticketUrl: 'https://tickets.example.com/101',
  imageUrl: null,
  saved: false,
};

describe('MusicConcertsTab and TrackseerrConcertsTab interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('MusicConcertsTab: searches city, picks suggestion, chooses radius, PUTs /api/account/trackseerr/location, and clears location', async () => {
    const notify = vi.fn();
    const updateData = vi.fn();

    const { calls } = stubFetch({
      'GET /api/account/music/favorite-artists': { artists: [], completed: true },
      'GET /api/account/music/listens': { items: [], total: 0, configured: true },
      'GET /api/taste/history-import/sources': { sources: [] },
      'GET /api/account/trackseerr/location/search': {
        items: [AUSTIN_SUGGESTION, PORTLAND_SUGGESTION],
      },
      'PUT /api/account/trackseerr/location': SAVED_LOCATION,
      'DELETE /api/account/trackseerr/location': null,
    });

    const { user, rerender } = renderWithProviders(
      <MusicConcertsTab
        userId={7}
        data={BASE_ACCOUNT_DATA}
        csrfToken="csrf-concert-1"
        notify={notify}
        updateData={updateData}
      />,
    );

    const searchInput = screen.getByLabelText('Search city or place');
    await user.type(searchInput, 'Austin');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    const austinOption = await screen.findByRole('button', { name: /Austin, TX, US/i });
    expect(screen.getByRole('button', { name: /Portland, OR, US/i })).toBeTruthy();

    const saveBtn = screen.getByRole('button', { name: 'Save location' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    await user.click(austinOption);
    expect(saveBtn.disabled).toBe(false);

    await user.selectOptions(screen.getByLabelText('Radius'), '100');
    await user.click(saveBtn);

    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith({
        kind: 'success',
        message: 'Concert location saved.',
      });
    });

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/account/trackseerr/location',
    );
    expect(putCall).toBeDefined();
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      city: 'Austin',
      region: 'TX',
      countryCode: 'US',
      latitude: 30.2672,
      longitude: -97.7431,
      radiusKm: 100,
    });
    expect(updateData).toHaveBeenCalledWith({
      ...BASE_ACCOUNT_DATA,
      location: SAVED_LOCATION,
    });

    // Re-render with the saved location and clear it
    rerender(
      <MusicConcertsTab
        userId={7}
        data={{ ...BASE_ACCOUNT_DATA, location: SAVED_LOCATION }}
        csrfToken="csrf-concert-1"
        notify={notify}
        updateData={updateData}
      />,
    );

    expect(screen.getByText('Austin, TX, US')).toBeTruthy();
    expect(screen.getByText('(100 km radius)')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith({
        kind: 'success',
        message: 'Concert location cleared.',
      });
    });
    expect(
      calls.some((c) => c.method === 'DELETE' && c.path === '/api/account/trackseerr/location'),
    ).toBe(true);
  });

  it('TrackseerrConcertsTab: saves and unsaves a show via PUT and DELETE', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/music/concerts/near-me': {
        configured: true,
        locationConfigured: true,
        items: [SHOW_NEARBY],
      },
      'GET /api/requests/music/concerts/saved': {
        configured: true,
        items: [],
      },
      'PUT /api/requests/music/concerts/saved/evt-101': null,
      'DELETE /api/requests/music/concerts/saved/evt-101': null,
    });

    const { user } = renderWithProviders(
      <TrackseerrConcertsTab active csrfToken="csrf-concert-2" userId={1} />,
    );

    const nearbySection = screen.getByRole('region', { name: 'Concerts near me' });
    const savedSection = screen.getByRole('region', { name: 'Saved shows' });

    const saveBtn = await within(nearbySection).findByRole('button', {
      name: 'Save Beck Live at Moody',
    });
    await user.click(saveBtn);

    expect(await screen.findByText('Show saved.')).toBeTruthy();
    expect(within(savedSection).getByText('Beck Live at Moody')).toBeTruthy();

    const putSave = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/requests/music/concerts/saved/evt-101',
    );
    expect(putSave).toBeDefined();
    expect((putSave?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe(
      'csrf-concert-2',
    );

    // Unsave from the saved shows section
    await user.click(
      within(savedSection).getByRole('button', { name: 'Unsave Beck Live at Moody' }),
    );

    expect(await screen.findByText('Removed from saved shows.')).toBeTruthy();
    expect(within(savedSection).queryByText('Beck Live at Moody')).toBeNull();
    expect(
      within(nearbySection).getByRole('button', { name: 'Save Beck Live at Moody' }),
    ).toBeTruthy();

    expect(
      calls.some(
        (c) =>
          c.method === 'DELETE' && c.path === '/api/requests/music/concerts/saved/evt-101',
      ),
    ).toBe(true);
  });

  it('MusicConcertsTab: a failed place search shows the error and leaves Search usable', async () => {
    stubFetch({
      'GET /api/account/music/favorite-artists': { artists: [], completed: true },
      'GET /api/account/music/listens': { items: [], total: 0, configured: true },
      'GET /api/taste/history-import/sources': { sources: [] },
      'GET /api/account/trackseerr/location/search': () => errorResponse(502, 'Search is unavailable.'),
    });
    const { user } = renderWithProviders(
      <MusicConcertsTab userId={7} data={BASE_ACCOUNT_DATA} csrfToken="c" notify={vi.fn()} updateData={vi.fn()} />,
    );

    await user.type(screen.getByLabelText('Search city or place'), 'Austin');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('Search is unavailable.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Search' }).hasAttribute('disabled')).toBe(false);
  });

  it('MusicConcertsTab: saves scrobble settings and unlinks Last.fm via PUT', async () => {
    const scrobbles = {
      scrobblingEnabled: false,
      listenbrainzConnected: false,
      listenbrainzUsername: null,
      lastfmConnected: true,
      lastfmUsername: 'alice-fm',
    };
    const notify = vi.fn();
    const { calls } = stubFetch({
      'GET /api/account/music/favorite-artists': { artists: [], completed: true },
      'GET /api/account/music/listens': { items: [], total: 0, configured: true },
      'GET /api/taste/history-import/sources': { sources: [] },
      'PUT /api/account/trackseerr/scrobbles': scrobbles,
    });
    const { user } = renderWithProviders(
      <MusicConcertsTab
        userId={7}
        data={{ ...BASE_ACCOUNT_DATA, scrobbles }}
        csrfToken="c"
        notify={notify}
        updateData={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('checkbox', { name: /Scrobbling off/ }));
    await user.type(screen.getByLabelText('User token'), 'lb-token');
    await user.click(screen.getByRole('button', { name: 'Save scrobble settings' }));
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(2));

    const bodies = calls
      .filter((c) => c.method === 'PUT')
      .map((c) => JSON.parse(String(c.init?.body)) as unknown);
    expect(bodies).toEqual([
      { scrobblingEnabled: true, listenbrainzToken: 'lb-token' },
      { unlinkLastfm: true },
    ]);
  });

  it('TrackseerrConcertsTab: a failed save reports the error and keeps the show unsaved', async () => {
    stubFetch({
      'GET /api/requests/music/concerts/near-me': {
        configured: true,
        locationConfigured: true,
        items: [SHOW_NEARBY],
      },
      'GET /api/requests/music/concerts/saved': { configured: true, items: [] },
      'PUT /api/requests/music/concerts/saved/evt-101': () => errorResponse(502, 'Could not save show.'),
    });
    const { user } = renderWithProviders(<TrackseerrConcertsTab active csrfToken="c" userId={1} />);

    await user.click(await screen.findByRole('button', { name: 'Save Beck Live at Moody' }));

    expect((await screen.findAllByText('Could not save show.')).length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: 'Save Beck Live at Moody' }).hasAttribute('disabled'),
    ).toBe(false);
  });
});
