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
import { TasteTuningButton, TasteTuningModal } from '../../../music/TasteTuningModal';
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

describe('TasteTuningModal and TasteTuningButton', () => {
  const initialSettings: TasteSettings = {
    likedGenres: ['electronic'],
    hiddenGenres: ['country'],
    moreArtists: [{ key: 'air', name: 'Air' }],
    hiddenArtists: [{ key: 'nickelback', name: 'Nickelback' }],
    suggestedGenres: [],
  };

  function routes(extra: FetchRoutes = {}): FetchRoutes {
    return {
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

  function Harness({ csrfToken = 'csrf-tune' }: { readonly csrfToken?: string | null }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <TasteTuningButton onOpen={() => setOpen(true)} />
        <TasteTuningModal
          open={open}
          csrfToken={csrfToken}
          userId={7}
          onClose={() => setOpen(false)}
        />
      </>
    );
  }

  beforeEach(() => {
    tasteHiddenStore.setOwner(null);
    tasteMapCache.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('opens via TasteTuningButton, adjusts items via Undo with CSRF header, and Cancel/Close sends nothing', async () => {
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
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toHaveLength(0);

    // Close/cancel before making changes sends no mutations.
    await user.click(screen.getByRole('button', { name: 'Tune your picks' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Nickelback')).toBeTruthy();
    expect(within(dialog).getByText('country')).toBeTruthy();
    expect(within(dialog).getByText('Air')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Close tune your picks' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);

    // Reopen and undo each item.
    await user.click(screen.getByRole('button', { name: 'Tune your picks' }));
    const reopened = await screen.findByRole('dialog');
    const undoArtist = (await within(reopened).findByRole('button', {
      name: 'Undo Nickelback',
    })) as HTMLButtonElement;
    const undoGenre = within(reopened).getByRole('button', {
      name: 'Undo country',
    }) as HTMLButtonElement;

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

    await waitFor(() => expect(within(reopened).queryByText('Nickelback')).toBeNull());
    expect(tasteHiddenStore.getSnapshot().artists.has('nickelback')).toBe(false);
    expect(invalidateSpy).toHaveBeenCalledWith(7);

    const deleteCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/taste/feedback/hide_artist/nickelback',
    );
    expect(csrfHeader(deleteCall?.init)).toBe('csrf-tune');

    await user.click(within(reopened).getByRole('button', { name: 'Undo country' }));
    await waitFor(() =>
      expect(
        within(reopened).getByText(
          'Nothing hidden. Hide an artist or genre from a card or the map and it shows up here.',
        ),
      ).toBeTruthy(),
    );
    expect(tasteHiddenStore.getSnapshot().genres.has('country')).toBe(false);

    await user.click(within(reopened).getByRole('button', { name: 'Undo Air' }));
    await waitFor(() =>
      expect(
        within(reopened).getByText(
          'No artists yet. Choose More like this on an artist card to lean Discover toward them.',
        ),
      ).toBeTruthy(),
    );
  });

  it('shows load and undo errors and blocks undo without a CSRF token', async () => {
    stubFetch({
      'GET /api/taste/settings': () => errorResponse(500, 'Could not read settings'),
    });
    const { user } = renderWithProviders(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Tune your picks' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not read settings');

    cleanup();
    vi.unstubAllGlobals();

    const { calls } = stubFetch(
      routes({
        'DELETE /api/taste/feedback/hide_artist/nickelback': () =>
          errorResponse(500, 'Undo failed'),
      }),
    );
    const second = renderWithProviders(<Harness />);
    await second.user.click(screen.getByRole('button', { name: 'Tune your picks' }));
    await second.user.click(await screen.findByRole('button', { name: 'Undo Nickelback' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Undo failed');
    expect(
      (screen.getByRole('button', { name: 'Undo Nickelback' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);

    cleanup();
    vi.unstubAllGlobals();

    const noCsrf = stubFetch(routes());
    const third = renderWithProviders(<Harness csrfToken={null} />);
    await third.user.click(screen.getByRole('button', { name: 'Tune your picks' }));
    await third.user.click(await screen.findByRole('button', { name: 'Undo Nickelback' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Sign in again to save that');
    expect(noCsrf.calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);
  });
});
