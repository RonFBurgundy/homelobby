// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteMap, TasteMapArtist, TasteMapWindow } from '@homelobby/shared';
import { useTasteMap } from '../../../../hooks/useTasteMap';
import { consumePendingOnboardingGuide } from '../../../../onboarding/flows';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { ArtistPickerModal } from '../../../music/ArtistPickerModal';
import { SpotifyHistoryImport } from '../../../music/SpotifyHistoryImport';
import { tasteHiddenStore } from '../../../music/tasteHiddenStore';
import { TasteMapPanel } from '../../../music/tasteMap/TasteMapPanel';
import type { TasteMapCanvasProps } from '../../../music/tasteMap/TasteMapCanvas';
import { tasteMapCache } from '../../../music/tasteMap/tasteMapCache';

// The map is painted on a <canvas>, which happy-dom cannot lay out or hit-test. This stand-in keeps
// its contract (tapping a genre island reports the selection) so the panel around it is real.
vi.mock('../../../music/tasteMap/TasteMapCanvas', () => ({
  TasteMapCanvas: ({ genres, onSelect }: TasteMapCanvasProps) => (
    <div>
      {genres.map((g) => (
        <button key={g.name} type="button" onClick={() => onSelect({ kind: 'genre', name: g.name })}>
          {`Island ${g.name}`}
        </button>
      ))}
    </div>
  ),
}));

function sent(calls: ReturnType<typeof stubFetch>['calls'], method: string, path: string): unknown {
  const call = calls.find((c) => c.method === method && c.path === path);
  return call === undefined ? undefined : JSON.parse(String(call.init?.body));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ArtistPickerModal', () => {
  const AIR = { name: 'Air', deezerId: '1', imageUrl: '' };
  const BECK = { name: 'Beck', deezerId: '2', imageUrl: '' };
  const favorites = (artists: unknown[] = []) => ({
    configured: true,
    accountLinked: true,
    artists,
    onboardingDone: false,
    shareRatings: false,
    ratingServers: [{ serverId: 'p', name: 'Plex', kind: 'plex', stars: true }],
  });
  const routes = (extra: FetchRoutes = {}): FetchRoutes => ({
    'GET /api/account/music/favorite-artists': favorites(),
    'GET /api/account/music/favorite-artists/suggestions': { items: [AIR] },
    'GET /api/account/music/favorite-artists/suggestions?q=beck': { items: [BECK] },
    'PUT /api/account/music/favorite-artists': favorites([{ ...BECK, rating: 5 }]),
    'GET /api/taste/sources': { sources: [] },
    ...extra,
  });

  function renderPicker(props: { mode?: 'onboarding' | 'edit' } = {}) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const onFinished = vi.fn();
    const result = renderWithProviders(
      <ArtistPickerModal
        open
        csrfToken="csrf-1"
        initial={[]}
        onClose={onClose}
        onSaved={onSaved}
        onFinished={onFinished}
        {...props}
      />,
    );
    return { ...result, onClose, onSaved, onFinished };
  }

  it('searches, picks, removes and saves favourites', async () => {
    const { calls } = stubFetch(routes());
    const { user, onClose, onSaved } = renderPicker();

    await user.click(await screen.findByRole('button', { name: 'Air' }));
    await user.click(screen.getByRole('button', { name: 'Remove Air' }));
    expect(screen.getByRole('button', { name: 'Air' }).getAttribute('aria-pressed')).toBe('false');

    await user.type(screen.getByLabelText('Search for an artist'), 'beck');
    await user.click(await screen.findByRole('button', { name: 'Beck' }));
    await user.click(screen.getByLabelText('Also tell Plex you like these'));
    await user.click(screen.getByRole('button', { name: 'Save artists' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(sent(calls, 'PUT', '/api/account/music/favorite-artists')).toMatchObject({
      artists: [{ name: 'Beck', deezerId: '2' }],
      shareRatings: true,
    });
  });

  it('a failed save keeps the picker open with the reason', async () => {
    stubFetch(
      routes({
        'PUT /api/account/music/favorite-artists': () => {
          throw new Error('Save refused');
        },
      }),
    );
    const { user, onClose } = renderPicker();
    await user.click(await screen.findByRole('button', { name: 'Air' }));
    await user.click(screen.getByRole('button', { name: 'Save artists' }));

    expect(await screen.findByText('Save refused')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    const save = screen.getByRole('button', { name: 'Save artists' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
  });

  it('Refresh suggestions asks for artists like the picks, and Cancel closes', async () => {
    const { calls } = stubFetch(routes());
    const { user, onClose } = renderPicker();
    await user.click(await screen.findByRole('button', { name: 'Air' }));
    await user.click(screen.getByRole('button', { name: 'Refresh suggestions' }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('seed=Air'))).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Skip for now records the skip while onboarding', async () => {
    const { calls } = stubFetch(routes({ 'POST /api/account/music/onboarding/skip': favorites() }));
    const { user, onClose } = renderPicker({ mode: 'onboarding' });
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('walks on to genres and ListenBrainz when a taste source exists', async () => {
    const settings = {
      likedGenres: [],
      hiddenGenres: [],
      moreArtists: [],
      hiddenArtists: [],
      suggestedGenres: ['rock'],
    };
    const lb = {
      scrobblingEnabled: true,
      lastfmConnected: false,
      lastfmUsername: null,
      listenbrainzConnected: false,
      listenbrainzUsername: null,
    };
    const { calls } = stubFetch(
      routes({
        'GET /api/taste/sources': { sources: [{ id: 'trackseerr', label: 'Music' }] },
        'GET /api/taste/settings': settings,
        'PUT /api/taste/genres': { ...settings, likedGenres: ['rock'] },
        'GET /api/account/trackseerr/scrobbles': { configured: true, config: lb },
        'PUT /api/account/trackseerr/scrobbles': {
          ...lb,
          listenbrainzConnected: true,
          listenbrainzUsername: 'sam',
        },
      }),
    );
    const { user, onClose, onFinished } = renderPicker();

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'rock: not chosen' }));
    expect(await screen.findByRole('button', { name: 'rock: liked' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await user.type(await screen.findByLabelText('ListenBrainz user token'), 'tok-1');
    expect(sent(calls, 'PUT', '/api/taste/genres')).toEqual({ liked: ['rock'], hidden: [] });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Connected as', { exact: false })).toBeTruthy();
    expect(sent(calls, 'PUT', '/api/account/trackseerr/scrobbles')).toEqual({
      listenbrainzToken: 'tok-1',
    });

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onFinished).toHaveBeenCalledWith('Discover will update shortly');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

function artist(over: Partial<TasteMapArtist>): TasteMapArtist {
  return {
    key: 'air',
    name: 'Air',
    genre: 'electronic',
    x: 0,
    y: 0,
    weight: 1,
    owned: true,
    liked: false,
    reason: null,
    libraryArtistId: null,
    discoveryId: 'd-air',
    ...over,
  };
}

function tasteMap(window: TasteMapWindow): TasteMap {
  return {
    genres: [{ name: 'electronic', weight: 1, x: 0, y: 0, radius: 1, liked: false }],
    artists: [artist({})],
    links: [],
    window,
    builtAt: '2026-01-01T00:00:00Z',
    status: 'ready',
    name: 'sam',
    deezerId: '',
    imageUrl: '',
  };
}

describe('TasteMapPanel', () => {
  const routes = (extra: FetchRoutes = {}): FetchRoutes => ({
    'GET /api/taste/map?window=365d': tasteMap('365d'),
    'GET /api/taste/map?window=all': tasteMap('all'),
    'GET /api/taste/map?window=time': tasteMap('time'),
    'GET /api/taste/settings': {
      likedGenres: [],
      hiddenGenres: [],
      moreArtists: [],
      hiddenArtists: [],
      suggestedGenres: [],
    },
    'GET /api/taste/map/timeline': {
      months: ['2025-11', '2025-12', '2026-01'],
      genres: { electronic: [0.2, 0.5, 1] },
      artists: { air: [0.2, 0.5, 1] },
      builtAt: '2026-01-31T00:00:00Z',
      status: 'ready',
    },
    'POST /api/taste/feedback': {
      likedGenres: [],
      hiddenGenres: [],
      moreArtists: [],
      hiddenArtists: [],
      suggestedGenres: [],
      effect: { lifted: 1, hidden: 0, favouriteAdded: false, favouritesFull: false, ratingSentTo: [] },
    },
    ...extra,
  });

  function Host({ onOpenArtist }: { readonly onOpenArtist: (a: TasteMapArtist) => void }) {
    const taste = useTasteMap(true, 'csrf-1', 7);
    return <TasteMapPanel taste={taste} onOpenArtist={onOpenArtist} />;
  }

  function renderMap() {
    const onOpenArtist = vi.fn<(a: TasteMapArtist) => void>();
    return { ...renderWithProviders(<Host onOpenArtist={onOpenArtist} />), onOpenArtist };
  }

  beforeEach(() => {
    tasteMapCache.clear();
    tasteHiddenStore.setOwner(null);
  });

  it('switches between time windows', async () => {
    const { calls } = stubFetch(routes());
    const { user } = renderMap();
    await screen.findByRole('button', { name: 'Air' });

    await user.click(screen.getByRole('button', { name: 'Lifetime' }));
    expect(screen.getByRole('button', { name: 'Lifetime' }).getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByText("Every play you've recorded, brightest = most played.")).toBeTruthy();
    expect(calls.some((c) => c.url.includes('window=all'))).toBe(true);
  });

  it('the Timeline scrubber changes the period shown', async () => {
    stubFetch(routes());
    const { user } = renderMap();
    await screen.findByRole('button', { name: 'Air' });

    await user.click(screen.getByRole('button', { name: 'Timeline' }));
    expect(await screen.findByText('Showing the 3 months ending Jan 2026.')).toBeTruthy();

    act(() => screen.getByRole('slider').focus());
    await user.keyboard('{ArrowUp}');
    expect(screen.getByText('Showing the 3 months ending Dec 2025.')).toBeTruthy();
    expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('December 2025');
  });

  it('an artist node opens its card, opens the artist and sends feedback', async () => {
    const { calls } = stubFetch(routes());
    const { user, onOpenArtist } = renderMap();

    await user.click(await screen.findByRole('button', { name: 'Air' }));
    const card = screen.getByRole('region', { name: 'Selected artist Air' });
    await user.click(within(card).getByRole('button', { name: 'Open artist' }));
    expect(onOpenArtist).toHaveBeenCalledWith(expect.objectContaining({ discoveryId: 'd-air' }));

    await user.click(within(card).getByRole('button', { name: 'More like this' }));
    expect(await screen.findByText('Discover will lean toward Air')).toBeTruthy();
    expect(sent(calls, 'POST', '/api/taste/feedback')).toEqual({ kind: 'more_artist', name: 'Air' });

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Selected artist Air' })).toBeNull();
  });

  it('a genre island offers Like and Hide', async () => {
    const { calls } = stubFetch(routes());
    const { user } = renderMap();

    await user.click(await screen.findByRole('button', { name: 'Island electronic' }));
    const card = screen.getByRole('region', { name: 'Selected genre' });
    await user.click(within(card).getByRole('button', { name: 'Hide' }));

    expect(await screen.findByText('Discover will skip electronic')).toBeTruthy();
    expect(sent(calls, 'POST', '/api/taste/feedback')).toEqual({
      kind: 'hide_genre',
      name: 'electronic',
    });
    expect(screen.queryByRole('button', { name: 'Island electronic' })).toBeNull();
  });

  it('Try again reloads a map that failed', async () => {
    let fail = true;
    stubFetch(
      routes({
        'GET /api/taste/map?window=365d': () => {
          if (fail) throw new Error('Map offline');
          return tasteMap('365d');
        },
      }),
    );
    const { user } = renderMap();
    expect(await screen.findByText('Map offline')).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Air' })).toBeTruthy();
  });
});

describe('SpotifyHistoryImport', () => {
  const HISTORY = JSON.stringify([
    { endTime: '2024-03-01 12:00', artistName: 'Air', trackName: 'La Femme', msPlayed: 200_000 },
  ]);
  const progress = (status: 'completed' | 'running') => ({
    jobId: 'j1',
    parsed: 1,
    imported: 1,
    duplicates: 0,
    skippedShort: 0,
    sentToListenbrainz: 0,
    totalPlays: 1,
    status,
    message: null,
  });
  const base = '/api/taste/history-import/trackseerr/jobs';
  const routes = (extra: FetchRoutes = {}): FetchRoutes => ({
    'GET /api/taste/history-import/sources': {
      sources: [{ id: 'trackseerr', label: 'Music', formats: ['spotify'] }],
    },
    [`POST ${base}`]: { jobId: 'j1' },
    [`POST ${base}/j1/plays`]: { accepted: 1, duplicates: 0, rejected: 0 },
    [`POST ${base}/j1/finish`]: progress('completed'),
    [`POST ${base}/j1/abort`]: progress('completed'),
    ...extra,
  });
  const LABEL = 'Listening history file (.zip or .json)';
  const file = (name: string, text: string) => new File([text], name);

  function renderImport() {
    return renderWithProviders(<SpotifyHistoryImport csrfToken="csrf-1" canSendToListenbrainz />);
  }

  it('uploads the plays from a chosen file and reports the result', async () => {
    const { calls } = stubFetch(routes());
    const { user } = renderImport();

    await user.click(await screen.findByLabelText('Also send to my ListenBrainz'));
    await user.upload(screen.getByLabelText(LABEL), file('StreamingHistory0.json', HISTORY));

    expect(await screen.findByText('Done. 1 added, 0 sent to ListenBrainz, 0 already here.')).toBeTruthy();
    expect(sent(calls, 'POST', base)).toEqual({
      format: 'spotify',
      sendToListenbrainz: true,
      totalPlays: 1,
    });
    expect(sent(calls, 'POST', `${base}/j1/plays`)).toMatchObject({
      batchNo: 0,
      plays: [{ a: 'Air', t: 'La Femme', ms: 200_000 }],
    });
  });

  it('shows progress while sending, locks the input, and Cancel aborts', async () => {
    const { calls } = stubFetch(
      routes({ [`POST ${base}/j1/plays`]: () => new Promise(() => undefined) }),
    );
    const { user } = renderImport();
    await user.upload(await screen.findByLabelText(LABEL), file('StreamingHistory0.json', HISTORY));

    expect(await screen.findByText('Sending… batch 1 of 1')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
    expect((screen.getByLabelText(LABEL) as HTMLInputElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Import cancelled.')).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.path === `${base}/j1/abort`)).toBe(true));
  });

  it('the file picker only offers .zip and .json', async () => {
    stubFetch(routes());
    renderImport();
    const input = await screen.findByLabelText(LABEL);
    expect(input.getAttribute('accept')).toBe('.zip,.json');
  });

  it('rejects a wrong file type without uploading anything', async () => {
    const { calls } = stubFetch(routes());
    renderImport();
    const anyFile = userEvent.setup({ applyAccept: false });
    await anyFile.upload(await screen.findByLabelText(LABEL), file('notes.txt', 'hello'));

    expect((await screen.findByRole('alert')).textContent).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('opens the how-to guide link', async () => {
    stubFetch(routes());
    const { user } = renderImport();
    await user.click(await screen.findByRole('link', { name: 'How to get your Spotify data' }));
    expect(window.location.hash).toBe('#/guides');
    expect(consumePendingOnboardingGuide()).toBe('spotify-history');
  });
});
