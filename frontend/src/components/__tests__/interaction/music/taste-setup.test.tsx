// @vitest-environment happy-dom
import { useState } from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteSettings } from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import {
  GenreChoiceGrid,
  genreChoiceOf,
  nextGenreChoice,
} from '../../../music/GenreChoiceGrid';
import { ListenBrainzStep } from '../../../music/ListenBrainzStep';
import { PickArtistsBanner } from '../../../music/PickArtistsBanner';
import { TasteSetupLine, tasteSetupNeeds } from '../../../music/TasteSetupLine';
import { TasteTuningSection } from '../../../music/TasteTuningSection';
import { MusicConcertsTab } from '../../../views/account/MusicConcertsTab';
import { tasteHiddenStore } from '../../../music/tasteHiddenStore';
import { tasteMapCache } from '../../../music/tasteMap/tasteMapCache';

function csrfHeader(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get('x-csrf-token');
}

function parsedBody(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
}

describe('GenreChoiceGrid', () => {
  afterEach(() => {
    cleanup();
  });

  it('cycles a genre through neutral -> liked -> hidden -> neutral on click', async () => {
    function Harness() {
      const [liked, setLiked] = useState<ReadonlySet<string>>(() => new Set(['jazz']));
      const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(['polka']));
      const cycle = (genre: string) => {
        const next = nextGenreChoice(genreChoiceOf(genre, liked, hidden));
        setLiked((prev) => {
          const out = new Set(prev);
          if (next === 'liked') out.add(genre);
          else out.delete(genre);
          return out;
        });
        setHidden((prev) => {
          const out = new Set(prev);
          if (next === 'hidden') out.add(genre);
          else out.delete(genre);
          return out;
        });
      };
      return (
        <GenreChoiceGrid
          genres={['ambient', 'jazz', 'polka']}
          liked={liked}
          hidden={hidden}
          onCycle={cycle}
        />
      );
    }

    const { user } = renderWithProviders(<Harness />);

    const ambientBtn = screen.getByRole('button', { name: 'ambient: not chosen' });
    expect(ambientBtn.getAttribute('data-active')).toBeNull();
    expect(screen.getByRole('button', { name: 'jazz: liked' }).getAttribute('data-active')).toBe('true');
    expect(screen.getByRole('button', { name: 'polka: hidden' }).className).toContain('line-through');

    await user.click(ambientBtn);
    expect(screen.getByRole('button', { name: 'ambient: liked' }).getAttribute('data-active')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'ambient: liked' }));
    expect(screen.getByRole('button', { name: 'ambient: hidden' }).className).toContain('line-through');

    await user.click(screen.getByRole('button', { name: 'ambient: hidden' }));
    expect(screen.getByRole('button', { name: 'ambient: not chosen' })).toBeTruthy();
  });

  it('supports custom spoken labels and disabled state', async () => {
    const onCycle = vi.fn();
    const { user } = renderWithProviders(
      <GenreChoiceGrid
        genres={['rock', 'pop']}
        liked={new Set(['rock'])}
        hidden={new Set(['pop'])}
        disabled
        labels={{ liked: 'boosted', hidden: 'muted' }}
        onCycle={onCycle}
      />,
    );

    const rock = screen.getByRole('button', { name: 'rock: boosted' }) as HTMLButtonElement;
    const pop = screen.getByRole('button', { name: 'pop: muted' }) as HTMLButtonElement;
    expect(rock.disabled).toBe(true);
    expect(pop.disabled).toBe(true);
    await user.click(rock);
    expect(onCycle).not.toHaveBeenCalled();
  });
});

describe('ListenBrainzStep', () => {
  const disconnectedConfig = {
    scrobblingEnabled: true,
    lastfmConnected: false,
    lastfmUsername: null,
    listenbrainzConnected: false,
    listenbrainzUsername: null,
  };

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('loads status, types token, submits PUT with CSRF header, and reports connected state', async () => {
    const onConnectedChange = vi.fn();
    const { calls } = stubFetch({
      'GET /api/account/trackseerr/scrobbles': { configured: true, config: disconnectedConfig },
      'PUT /api/account/trackseerr/scrobbles': {
        ...disconnectedConfig,
        listenbrainzConnected: true,
        listenbrainzUsername: 'sam',
      },
    });

    const { user } = renderWithProviders(
      <ListenBrainzStep csrfToken="csrf-lb" onConnectedChange={onConnectedChange} />,
    );

    const input = (await screen.findByLabelText('ListenBrainz user token')) as HTMLInputElement;
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    expect(onConnectedChange).toHaveBeenLastCalledWith(false);

    await user.type(input, '  lb-tok-123  ');
    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);

    expect(await screen.findByText('Connected as', { exact: false })).toBeTruthy();
    expect(screen.getByText('sam')).toBeTruthy();
    expect(onConnectedChange).toHaveBeenLastCalledWith(true);

    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/account/trackseerr/scrobbles');
    expect(putCall).toBeTruthy();
    expect(csrfHeader(putCall?.init)).toBe('csrf-lb');
    expect(parsedBody(putCall?.init)).toEqual({ listenbrainzToken: 'lb-tok-123' });
  });

  it('shows connected user immediately when already linked', async () => {
    const onConnectedChange = vi.fn();
    stubFetch({
      'GET /api/account/trackseerr/scrobbles': {
        configured: true,
        config: {
          ...disconnectedConfig,
          listenbrainzConnected: true,
          listenbrainzUsername: 'alice',
        },
      },
    });

    renderWithProviders(
      <ListenBrainzStep csrfToken="csrf-lb" onConnectedChange={onConnectedChange} />,
    );

    expect(await screen.findByText('alice')).toBeTruthy();
    expect(screen.queryByLabelText('ListenBrainz user token')).toBeNull();
    expect(onConnectedChange).toHaveBeenLastCalledWith(true);
  });

  it('renders an alert when initial load fails and keeps Save usable on submit error', async () => {
    stubFetch({
      'GET /api/account/trackseerr/scrobbles': () => errorResponse(500, 'Scrobble backend offline'),
    });
    renderWithProviders(
      <ListenBrainzStep csrfToken="csrf-lb" onConnectedChange={vi.fn()} />,
    );
    expect((await screen.findByRole('alert')).textContent).toContain('Scrobble backend offline');

    cleanup();
    vi.unstubAllGlobals();

    stubFetch({
      'GET /api/account/trackseerr/scrobbles': { configured: true, config: disconnectedConfig },
      'PUT /api/account/trackseerr/scrobbles': () => errorResponse(400, 'Invalid ListenBrainz token'),
    });
    const { user } = renderWithProviders(
      <ListenBrainzStep csrfToken="csrf-lb" onConnectedChange={vi.fn()} />,
    );

    await user.type(await screen.findByLabelText('ListenBrainz user token'), 'bad-token');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Invalid ListenBrainz token');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('refuses submit without a CSRF token and sends no PUT', async () => {
    const { calls } = stubFetch({
      'GET /api/account/trackseerr/scrobbles': { configured: true, config: disconnectedConfig },
    });
    const { user } = renderWithProviders(
      <ListenBrainzStep csrfToken={null} onConnectedChange={vi.fn()} />,
    );

    await user.type(await screen.findByLabelText('ListenBrainz user token'), 'tok-1');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Session expired');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });
});

describe('PickArtistsBanner', () => {
  afterEach(() => {
    cleanup();
  });

  it('triggers Pick artists, Connect ListenBrainz, Import listening history, and Not now', async () => {
    const onStart = vi.fn();
    const onDismiss = vi.fn();
    const onSetup = vi.fn();
    const onImportHistory = vi.fn();

    const { user } = renderWithProviders(
      <PickArtistsBanner
        onStart={onStart}
        onDismiss={onDismiss}
        artUrls={['/a.jpg', '/b.jpg', '/c.jpg', '/d.jpg']}
        listenBrainz={{ connected: false, onSetup }}
        onImportHistory={onImportHistory}
      />,
    );

    expect(screen.getByRole('region', { name: 'Make Discover yours' }).querySelectorAll('img')).toHaveLength(4);

    await user.click(screen.getByRole('button', { name: 'Pick artists' }));
    await user.click(screen.getByRole('button', { name: /ListenBrainz/ }));
    await user.click(screen.getByRole('button', { name: 'Import listening history' }));
    await user.click(screen.getByRole('button', { name: 'Not now' }));

    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onSetup).toHaveBeenCalledTimes(1);
    expect(onImportHistory).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('disables Not now while dismissing and shows connected ListenBrainz button disabled', () => {
    renderWithProviders(
      <PickArtistsBanner
        onDismiss={vi.fn()}
        isDismissing
        artUrls={[]}
        listenBrainz={{ connected: true, onSetup: vi.fn() }}
        message="Custom discovery prompt"
      />,
    );

    expect(screen.getByText('Custom discovery prompt')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Not now' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Connected/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('TasteSetupLine', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders nothing when neither line is shown and computes setup needs', () => {
    expect(tasteSetupNeeds(null)).toEqual({
      picks: false,
      listenbrainz: false,
      listenbrainzHasListens: false,
    });
    expect(
      tasteSetupNeeds({ hasPicks: false, hasListens: false, listenbrainzConnected: false }),
    ).toEqual({
      picks: true,
      listenbrainz: true,
      listenbrainzHasListens: false,
    });
    expect(
      tasteSetupNeeds({ hasPicks: true, hasListens: true, listenbrainzConnected: false }),
    ).toEqual({
      picks: false,
      listenbrainz: true,
      listenbrainzHasListens: true,
    });

    renderWithProviders(
      <TasteSetupLine showPicks={false} showListenBrainz={false} onSetupListenBrainz={vi.fn()} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/Pick a few artists|Connect ListenBrainz/)).toBeNull();
  });

  it('triggers Pick artists and Set up callbacks', async () => {
    const onPickArtists = vi.fn();
    const onSetupListenBrainz = vi.fn();
    const { user } = renderWithProviders(
      <TasteSetupLine
        showPicks
        showListenBrainz
        onPickArtists={onPickArtists}
        onSetupListenBrainz={onSetupListenBrainz}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Pick artists' }));
    await user.click(screen.getByRole('button', { name: 'Set up' }));
    expect(onPickArtists).toHaveBeenCalledTimes(1);
    expect(onSetupListenBrainz).toHaveBeenCalledTimes(1);
  });
});

describe('Account taste settings: Hidden and boosted', () => {
  const initialSettings: TasteSettings = {
    likedGenres: ['electronic'],
    hiddenGenres: ['country'],
    moreArtists: [{ key: 'air', name: 'Air' }],
    hiddenArtists: [{ key: 'nickelback', name: 'Nickelback' }],
    suggestedGenres: [],
  };

  function routes(extra: FetchRoutes = {}): FetchRoutes {
    return {
      ...TAB_ROUTES,
      'GET /api/taste/settings': initialSettings,
      'DELETE /api/taste/feedback/hide_artist/nickelback': {
        ...initialSettings,
        hiddenArtists: [],
      },
      'DELETE /api/taste/feedback/hide_genre/country': {
        ...initialSettings,
        hiddenArtists: [],
        hiddenGenres: [],
      },
      'DELETE /api/taste/feedback/more_artist/air': {
        ...initialSettings,
        hiddenArtists: [],
        hiddenGenres: [],
        moreArtists: [],
      },
      ...extra,
    };
  }

  const ACCOUNT_DATA = {
    requiresUserAuth: false,
    accountLinked: true,
    username: 'alice',
    role: 'user',
    quota: null,
    autoApprove: null,
    scrobbles: null,
    location: null,
  };

  function Harness({
    csrfToken = 'csrf-tune',
    requiresUserAuth = false,
  }: {
    readonly csrfToken?: string | null;
    readonly requiresUserAuth?: boolean;
  }) {
    return (
      <MusicConcertsTab
        data={{ ...ACCOUNT_DATA, requiresUserAuth }}
        csrfToken={csrfToken}
        userId={7}
        notify={() => undefined}
        updateData={() => undefined}
      />
    );
  }

  /** The Genres card lists the same genres, so tuning assertions stay inside their own card. */
  const tuning = () => within(screen.getByRole('region', { name: 'Hidden and boosted' }));

  /** The other cards on the tab load their own data. */
  const TAB_ROUTES: FetchRoutes = {
    'GET /api/account/music/favorite-artists': {
      configured: true,
      accountLinked: true,
      shareRatings: false,
      ratingServers: [],
      artists: [],
      onboardingDone: true,
    },
    'GET /api/account/music/listens': { configured: true, items: [], hasMore: false },
    'GET /api/taste/history-import/sources': { sources: [] },
  };

  beforeEach(() => {
    tasteHiddenStore.setOwner(null);
    tasteMapCache.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists hidden and boosted choices and removes each one with a CSRF DELETE', async () => {
    let resolveUndo: ((val: TasteSettings) => void) | null = null;
    const { calls } = stubFetch(
      routes({
        'DELETE /api/taste/feedback/hide_artist/nickelback': () =>
          new Promise<TasteSettings>((resolve) => {
            resolveUndo = resolve;
          }),
      }),
    );

    tasteHiddenStore.hide(7, 'artist', 'Nickelback');
    tasteHiddenStore.hide(7, 'genre', 'country');
    const invalidateSpy = vi.spyOn(tasteMapCache, 'invalidate');

    const { user } = renderWithProviders(<Harness />);
    expect(screen.getByRole('heading', { name: 'Hidden and boosted' })).toBeTruthy();
    expect(await screen.findByText('Nickelback')).toBeTruthy();
    expect(tuning().getByText('country')).toBeTruthy();
    expect(screen.getByText('Air')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);

    const undoArtist = screen.getByRole('button', {
      name: 'Unhide Nickelback',
    }) as HTMLButtonElement;
    const undoGenre = tuning().getByRole('button', { name: 'Unhide country' }) as HTMLButtonElement;

    await user.click(undoArtist);
    // While in flight, all Undo buttons are disabled.
    expect(undoArtist.disabled).toBe(true);
    expect(undoGenre.disabled).toBe(true);
    await user.click(undoGenre);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);

    resolveUndo!({
      ...initialSettings,
      hiddenArtists: [],
    });

    await waitFor(() => expect(screen.queryByText('Nickelback')).toBeNull());
    expect(tasteHiddenStore.getSnapshot().artists.has('nickelback')).toBe(false);
    expect(invalidateSpy).toHaveBeenCalledWith(7);

    const deleteCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/taste/feedback/hide_artist/nickelback',
    );
    expect(csrfHeader(deleteCall?.init)).toBe('csrf-tune');

    await user.click(tuning().getByRole('button', { name: 'Unhide country' }));
    await waitFor(() =>
      expect(
        screen.getByText(
          'Nothing hidden. Hide an artist or genre from a card or the map and it shows up here.',
        ),
      ).toBeTruthy(),
    );
    expect(tasteHiddenStore.getSnapshot().genres.has('country')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Undo Air' }));
    await waitFor(() =>
      expect(
        screen.getByText(
          'No artists yet. Choose More like this on an artist card to lean Discover toward them.',
        ),
      ).toBeTruthy(),
    );
  });

  it('shows load and undo errors and blocks undo without a CSRF token', async () => {
    stubFetch({
      ...TAB_ROUTES,
      'GET /api/taste/settings': () => errorResponse(500, 'Could not read settings'),
    });
    renderWithProviders(<Harness />);
    expect((await tuning().findByRole('alert')).textContent).toContain('Could not read settings');

    cleanup();
    vi.unstubAllGlobals();

    const { calls } = stubFetch(
      routes({
        'DELETE /api/taste/feedback/hide_artist/nickelback': () =>
          errorResponse(500, 'Undo failed'),
      }),
    );
    const second = renderWithProviders(<Harness />);
    await second.user.click(await screen.findByRole('button', { name: 'Unhide Nickelback' }));

    expect((await screen.findByText('Undo failed')).textContent).toContain('Undo failed');
    expect(
      (screen.getByRole('button', { name: 'Unhide Nickelback' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);

    cleanup();
    vi.unstubAllGlobals();

    const noCsrf = stubFetch(routes());
    const third = renderWithProviders(<TasteTuningSection csrfToken={null} userId={7} />);
    await third.user.click(await screen.findByRole('button', { name: 'Unhide Nickelback' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Sign in again to save that');
    expect(noCsrf.calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);
  });

  it('still offers Unhide when per-user TrackSeerr settings are unavailable', async () => {
    const { calls } = stubFetch(routes());
    const { user } = renderWithProviders(<Harness requiresUserAuth />);
    await user.click(await screen.findByRole('button', { name: 'Unhide Nickelback' }));
    await waitFor(() => expect(screen.queryByText('Nickelback')).toBeNull());
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
      '/api/taste/feedback/hide_artist/nickelback',
    ]);
  });

  it('reloads the hidden list after genres are saved in the artist picker', async () => {
    const hidPolka: TasteSettings = { ...initialSettings, hiddenGenres: ['country', 'polka'] };
    let stored: TasteSettings = { ...initialSettings, suggestedGenres: ['polka'] };
    const { calls } = stubFetch(
      routes({
        'GET /api/taste/settings': () => stored,
        'GET /api/taste/sources': {
          sources: [{ id: 'src-1', kind: 'listenbrainz', label: 'ListenBrainz', username: 'alice' }],
        },
        'GET /api/account/music/favorite-artists/suggestions': { items: [] },
        'PUT /api/taste/genres': () => {
          stored = hidPolka;
          return stored;
        },
      }),
    );
    const { user } = renderWithProviders(<Harness />);
    expect(await tuning().findByText('country')).toBeTruthy();
    expect(tuning().queryByRole('button', { name: 'Unhide polka' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Edit favourite artists' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    // neutral -> liked -> hidden
    await user.click(await screen.findByRole('button', { name: 'polka: not chosen' }));
    await user.click(screen.getByRole('button', { name: 'polka: liked' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await tuning().findByRole('button', { name: 'Unhide polka' })).toBeTruthy();
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/api/taste/genres');
    expect(parsedBody(put?.init)).toEqual({ liked: ['electronic'], hidden: ['country', 'polka'] });
  });
});
