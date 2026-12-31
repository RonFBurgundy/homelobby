// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MusicMix, MusicPlaylist, MusicPlaylistTrack } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { TrackseerrRequestsPanel } from '../../../views/requests/TrackseerrRequestsPanel';
import { TrackseerrMixesTab } from '../../../views/requests/TrackseerrMixesTab';

/** Like `stubFetch`, but the listed routes answer with an error status and body. */
function stubWithErrors(
  routes: FetchRoutes,
  errors: Record<string, { status: number; body: unknown }>,
) {
  const base = stubFetch(routes);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
      const failure = errors[`${(init?.method ?? 'GET').toUpperCase()} ${url.pathname}`];
      if (failure === undefined) return base.mock(input, init);
      return new Response(JSON.stringify(failure.body), {
        status: failure.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  return base;
}

function body(calls: ReturnType<typeof stubFetch>['calls'], method: string, path: string): unknown {
  const call = calls.find((c) => c.method === method && c.path === path);
  return call === undefined ? undefined : JSON.parse(String(call.init?.body));
}

const MIX: MusicMix = {
  id: 'mx1',
  mixType: 'discover_weekly',
  name: 'Monday finds',
  seedArtist: null,
  trackCount: 30,
  discoveryRatio: 0.7,
  seedWindowDays: 14,
  excludedGenres: [],
  autoAcquireMissing: false,
  maxWeeklyAcquisitions: 10,
  enabled: true,
  lastGeneratedAt: null,
};

const mixesRoutes = (extra: FetchRoutes = {}): FetchRoutes => ({
  'GET /api/requests/music/mixes': { configured: true, mixes: [MIX], maxMixes: 10 },
  ...extra,
});

function renderMixes() {
  return renderWithProviders(<TrackseerrMixesTab active csrfToken="csrf-1" />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TrackseerrMixesTab and MixEditorModal', () => {
  it('creates an artist radio mix from the editor', async () => {
    const created: MusicMix = { ...MIX, id: 'mx2', name: 'Radio one', mixType: 'artist_radio', seedArtist: 'Air' };
    const { calls } = stubFetch(mixesRoutes({ 'POST /api/requests/music/mixes': created }));
    const { user } = renderMixes();
    await screen.findByText('Monday finds');

    await user.click(screen.getByRole('button', { name: 'Add mix' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Type'), 'artist_radio');
    await user.type(within(dialog).getByLabelText('Seed artist'), 'Air');
    await user.type(within(dialog).getByLabelText('Name'), 'Radio one');
    await user.click(within(dialog).getByLabelText('Auto-request missing tracks'));
    await user.clear(within(dialog).getByLabelText('Max requests per week (0-100)'));
    await user.type(within(dialog).getByLabelText('Max requests per week (0-100)'), '3');
    await user.type(within(dialog).getByLabelText('Excluded genres'), 'metal, country');
    await user.click(within(dialog).getByRole('button', { name: 'Create mix' }));

    expect(await screen.findByText('Created mix "Radio one".')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Radio one')).toBeTruthy();
    expect(body(calls, 'POST', '/api/requests/music/mixes')).toMatchObject({
      mixType: 'artist_radio',
      seedArtist: 'Air',
      name: 'Radio one',
      autoAcquireMissing: true,
      maxWeeklyAcquisitions: 3,
      excludedGenres: ['metal', 'country'],
    });
  });

  it('shows why a mix cannot be saved and keeps the editor open', async () => {
    stubWithErrors(mixesRoutes(), {
      'POST /api/requests/music/mixes': { status: 409, body: { error: 'x', code: 'mix_limit' } },
    });
    const { user } = renderMixes();
    await screen.findByText('Monday finds');
    await user.click(screen.getByRole('button', { name: 'Add mix' }));
    await user.click(await screen.findByRole('button', { name: 'Create mix' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      "You've reached the maximum of 10 mixes.",
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('edits only the changed fields', async () => {
    const { calls } = stubFetch(
      mixesRoutes({ 'PUT /api/requests/music/mixes/mx1': { ...MIX, name: 'Renamed', enabled: false } }),
    );
    const { user } = renderMixes();
    await screen.findByText('Monday finds');

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Renamed');
    await user.click(within(dialog).getByLabelText('Enabled'));
    await user.click(within(dialog).getByRole('button', { name: 'Save mix' }));

    expect(await screen.findByText('Updated mix "Renamed".')).toBeTruthy();
    expect(screen.getByText('Paused')).toBeTruthy();
    expect(body(calls, 'PUT', '/api/requests/music/mixes/mx1')).toEqual({
      name: 'Renamed',
      enabled: false,
    });
  });

  it('deletes a mix only after confirming', async () => {
    const { calls } = stubFetch(mixesRoutes({ 'DELETE /api/requests/music/mixes/mx1': { ok: true } }));
    const { user } = renderMixes();
    await screen.findByText('Monday finds');

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Mix deleted.')).toBeTruthy();
    expect(screen.queryByText('Monday finds')).toBeNull();
  });

  it('previews, generates and checks the result', async () => {
    const track = { artist: 'Air', title: 'La Femme', album: null, origin: 'library', status: 'available' };
    const { calls } = stubFetch(
      mixesRoutes({
        'POST /api/requests/music/mixes/mx1/preview': { tracks: [track] },
        'POST /api/requests/music/mixes/mx1/generate': { status: 'queued' },
        'GET /api/requests/music/mixes/mx1/result': {
          result: {
            mixId: 'mx1',
            generatedAt: '2026-04-01T00:00:00Z',
            total: 1,
            available: 1,
            missing: 0,
            acquisitionsQueued: 0,
            quotaRemaining: null,
            synced: true,
            syncError: null,
            tracks: [track],
          },
        },
      }),
    );
    const { user } = renderMixes();
    await screen.findByText('Monday finds');

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Air — La Femme')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.queryByText('Air — La Femme')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(await screen.findByText('Generating "Monday finds"…')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Check result' }));
    expect(await screen.findByText('1 of 1 in library · 0 missing · 0 requested')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Result' }));
    expect(screen.queryByText('1 of 1 in library · 0 missing · 0 requested')).toBeNull();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('a cooldown error leaves Generate usable', async () => {
    stubWithErrors(mixesRoutes(), {
      'POST /api/requests/music/mixes/mx1/generate': {
        status: 429,
        body: { error: 'x', code: 'cooldown' },
      },
    });
    const { user } = renderMixes();
    await screen.findByText('Monday finds');
    await user.click(screen.getByRole('button', { name: 'Generate' }));

    expect(
      await screen.findByText('This mix was generated recently; try again in a few minutes.'),
    ).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Generate' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('insufficient history offers the account setup', async () => {
    stubWithErrors(
      mixesRoutes({
        'GET /api/account/trackseerr/scrobbles': { config: null },
        'GET /api/account/music/favorite-artists': {
          configured: true,
          accountLinked: true,
          artists: [],
          onboardingDone: false,
          shareRatings: false,
          ratingServers: [],
        },
      }),
      {
        'POST /api/requests/music/mixes/mx1/preview': {
          status: 409,
          body: { error: 'x', code: 'insufficient_history' },
        },
      },
    );
    const onOpenAccount = vi.fn();
    const { user } = renderWithProviders(
      <TrackseerrMixesTab active csrfToken="csrf-1" onOpenAccount={onOpenAccount} />,
    );
    await screen.findByText('Monday finds');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await user.click(await screen.findByRole('button', { name: 'Set up favourite artists' }));

    expect(onOpenAccount).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

const PLAYLIST: MusicPlaylist = {
  id: 'pl1',
  name: 'Road trip',
  service: 'spotify',
  description: '',
  posterUrl: null,
  enabled: true,
  trackCount: 2,
  missingCount: 2,
  availableCount: 0,
};

function track(title: string): MusicPlaylistTrack {
  return {
    title,
    artist: 'Air',
    album: null,
    position: 1,
    availability: 'missing',
    requestState: null,
    requestable: true,
  };
}

const playlistRoutes = (extra: FetchRoutes = {}): FetchRoutes => ({
  'GET /api/requests/music/playlists': {
    configured: true,
    playlists: [PLAYLIST],
    trackseerrUrl: null,
  },
  'GET /api/requests/music/plex-playlists': { configured: true, playlists: [] },
  'GET /api/requests/music/playlists/pl1/tracks': {
    playlistId: 'pl1',
    tracks: [track('One'), track('Two')],
    total: 2,
    missing: 2,
    synced: true,
  },
  ...extra,
});

function renderPanel() {
  return renderWithProviders(
    <TitleActionsProvider
      csrfToken="csrf-1"
      userId={7}
      isAdmin={false}
      navigate={vi.fn()}
      initialQuotas={[]}
      initialIssueProviders={[]}
      skipFetch
    >
      <TrackseerrRequestsPanel active csrfToken="csrf-1" userId={7} />
    </TitleActionsProvider>,
  );
}

describe('Add playlist and playlist rows', () => {
  const added: MusicPlaylist = { ...PLAYLIST, id: 'pl2', name: 'Fresh', service: 'deezer' };

  it('adds a playlist with the chosen service', async () => {
    const { calls } = stubFetch(
      playlistRoutes({ 'POST /api/requests/music/playlists': { playlist: added } }),
    );
    const { user } = renderPanel();
    await screen.findByText('Road trip');

    await user.click(screen.getByRole('button', { name: 'Add playlist' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add playlist' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Please enter a playlist URL or ID.');

    await user.type(within(dialog).getByLabelText('Playlist URL or ID'), ' abc123 ');
    await user.selectOptions(within(dialog).getByLabelText('Music service'), 'deezer');
    await user.click(within(dialog).getByRole('button', { name: 'Add playlist' }));

    expect(await screen.findByText('Added playlist "Fresh".')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Fresh')).toBeTruthy();
    expect(body(calls, 'POST', '/api/requests/music/playlists')).toEqual({
      urlOrId: 'abc123',
      service: 'deezer',
    });
  });

  it('a failed add keeps the modal open with the reason', async () => {
    stubWithErrors(playlistRoutes(), {
      'POST /api/requests/music/playlists': { status: 502, body: { error: 'Unable to create playlist' } },
    });
    const { user } = renderPanel();
    await screen.findByText('Road trip');
    await user.click(screen.getByRole('button', { name: 'Add playlist' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Playlist URL or ID'), 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Add playlist' }));

    expect((await within(dialog).findByRole('alert')).textContent).toContain('Unable to add playlist');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('pauses and deletes a playlist', async () => {
    const { calls } = stubFetch(
      playlistRoutes({
        'PUT /api/requests/music/playlists/pl1/enabled': { ok: true },
        'DELETE /api/requests/music/playlists/pl1': { ok: true },
      }),
    );
    const { user } = renderPanel();
    await screen.findByText('Road trip');

    await user.click(screen.getByRole('button', { name: 'Pause Road trip' }));
    expect(await screen.findByRole('button', { name: 'Resume Road trip' })).toBeTruthy();
    expect(body(calls, 'PUT', '/api/requests/music/playlists/pl1/enabled')).toEqual({ enabled: false });

    await user.click(screen.getByRole('button', { name: 'Delete Road trip' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(await screen.findByText('Playlist deleted.')).toBeTruthy();
    expect(screen.queryByText('Road trip')).toBeNull();
  });

  it('requests a single track from its row', async () => {
    const { calls } = stubFetch(
      playlistRoutes({ 'POST /api/requests/music': { ok: true, requestId: 'r1', status: 'pending' } }),
    );
    const { user } = renderPanel();
    await user.click(await screen.findByText('Road trip'));
    await screen.findByText('One');

    await user.click(screen.getByRole('button', { name: 'Request One' }));

    await waitFor(() =>
      expect(within(screen.getByText('One').closest('li') as HTMLElement).getByText('Requested')).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: 'Request One' })).toBeNull();
    expect(body(calls, 'POST', '/api/requests/music')).toMatchObject({
      itemType: 'track',
      title: 'One',
      artist: 'Air',
    });
  });

  it('a requested track row offers no cancel and no title window, so nothing here can go stale', async () => {
    const { calls } = stubFetch(
      playlistRoutes({ 'POST /api/requests/music': { ok: true, requestId: 'r1', status: 'pending' } }),
    );
    const { user } = renderPanel();
    await user.click(await screen.findByText('Road trip'));
    await user.click(await screen.findByRole('button', { name: 'Request One' }));
    const row = screen.getByText('One').closest('li') as HTMLElement;
    await within(row).findByText('Requested');

    await user.click(screen.getByText('One'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
    expect(calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /api/requests/music',
    ]);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(new Headers(post.init?.headers).get('x-csrf-token')).toBe('csrf-1');
  });

  it('selects tracks and requests them as a batch', async () => {
    const { calls } = stubFetch(
      playlistRoutes({
        'POST /api/requests/music/requests/batch': { ok: true, requested: 2, skipped: 0 },
      }),
    );
    const { user } = renderPanel();
    await user.click(await screen.findByText('Road trip'));
    await screen.findByText('One');

    await user.click(screen.getByRole('checkbox', { name: 'Select One' }));
    expect(screen.getByText('1 selected')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Request selected (2)' }));

    expect(await screen.findByText('Requested 2 tracks')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Request missing (0)' })).toBeTruthy();
    const sent = body(calls, 'POST', '/api/requests/music/requests/batch') as {
      requests: { title: string }[];
    };
    expect(sent.requests.map((r) => r.title)).toEqual(['One', 'Two']);
  });

  it('Request missing sends every requestable track', async () => {
    const { calls } = stubFetch(
      playlistRoutes({
        'POST /api/requests/music/requests/batch': { ok: true, requested: 1, skipped: 1 },
      }),
    );
    const { user } = renderPanel();
    await user.click(await screen.findByText('Road trip'));
    await user.click(await screen.findByRole('button', { name: 'Request missing (2)' }));

    expect(
      await screen.findByText('Requested 1 track, 1 skipped (already requested or over quota)'),
    ).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('shows and hides the tracks of a Plex playlist', async () => {
    stubFetch(
      playlistRoutes({
        'GET /api/requests/music/plex-playlists': {
          configured: true,
          playlists: [
            {
              ratingKey: '99',
              title: 'Plex mix',
              kind: 'regular',
              trackCount: 1,
              durationMs: 60000,
              thumbUrl: null,
              updatedAt: null,
            },
          ],
        },
        'GET /api/requests/music/plex-playlists/99/items': {
          items: [{ id: 'i1', title: 'Sexy Boy', artist: 'Air', album: '', durationMs: 60000 }],
        },
      }),
    );
    const { user } = renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Show tracks' }));
    expect(await screen.findByText('Sexy Boy')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hide tracks' }));
    expect(screen.queryByText('Sexy Boy')).toBeNull();
  });
});
