// @vitest-environment happy-dom
import { useState } from 'react';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteMap, TasteMapArtist, TasteMapWindow } from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { tasteHiddenStore } from '../../../music/tasteHiddenStore';
import {
  MusicTasteMapView,
  MusicViewToggle,
} from '../../../music/tasteMap/MusicTasteMapSection';
import type { TasteMapCanvasProps } from '../../../music/tasteMap/TasteMapCanvas';
import type { MusicViewMode } from '../../../music/tasteMap/musicViewMode';
import { tasteMapCache } from '../../../music/tasteMap/tasteMapCache';

// The map is painted on a <canvas>, which happy-dom cannot lay out or hit-test. This stand-in
// preserves the canvas selection contract for both genre islands and artist lights.
vi.mock('../../../music/tasteMap/TasteMapCanvas', () => ({
  TasteMapCanvas: ({ genres, artists, onSelect }: TasteMapCanvasProps) => (
    <div>
      {genres.map((g) => (
        <button key={g.name} type="button" onClick={() => onSelect({ kind: 'genre', name: g.name })}>
          {`Island ${g.name}`}
        </button>
      ))}
      {artists.map((a) => (
        <button key={a.key} type="button" onClick={() => onSelect({ kind: 'artist', key: a.key })}>
          {`Node ${a.name}`}
        </button>
      ))}
    </div>
  ),
}));

function csrfHeader(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get('x-csrf-token');
}

function parsedBody(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
}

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

function tasteMap(window: TasteMapWindow, overrides: Partial<TasteMap> = {}): TasteMap {
  return {
    genres: [{ name: 'electronic', weight: 1, x: 0, y: 0, radius: 1, liked: false }],
    artists: [
      artist({}),
      artist({
        key: 'boards',
        name: 'Boards of Canada',
        discoveryId: null,
        libraryArtistId: 'lib-boc',
      }),
    ],
    links: [],
    window,
    builtAt: '2026-01-01T00:00:00Z',
    status: 'ready',
    name: 'sam',
    deezerId: '',
    imageUrl: '',
    ...overrides,
  };
}

describe('MusicViewToggle', () => {
  afterEach(() => {
    cleanup();
  });

  it('switches between Rows and Map views and updates aria-pressed', async () => {
    const onChange = vi.fn<(mode: MusicViewMode) => void>();
    function Harness() {
      const [mode, setMode] = useState<MusicViewMode>('rows');
      return (
        <MusicViewToggle
          mode={mode}
          onChange={(next) => {
            setMode(next);
            onChange(next);
          }}
        />
      );
    }

    const { user } = renderWithProviders(<Harness />);
    const rowsBtn = screen.getByRole('button', { name: 'Rows view' });
    const mapBtn = screen.getByRole('button', { name: 'Map view' });

    expect(rowsBtn.getAttribute('aria-pressed')).toBe('true');
    expect(mapBtn.getAttribute('aria-pressed')).toBe('false');

    await user.click(mapBtn);
    expect(onChange).toHaveBeenCalledWith('map');
    expect(mapBtn.getAttribute('aria-pressed')).toBe('true');
    expect(rowsBtn.getAttribute('aria-pressed')).toBe('false');

    await user.click(rowsBtn);
    expect(onChange).toHaveBeenCalledWith('rows');
    expect(rowsBtn.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('MusicTasteMapView', () => {
  const defaultSettings = {
    likedGenres: [],
    hiddenGenres: [],
    moreArtists: [],
    hiddenArtists: [],
    suggestedGenres: [],
  };

  function routes(extra: FetchRoutes = {}): FetchRoutes {
    return {
      'GET /api/taste/map?window=365d': tasteMap('365d'),
      'GET /api/taste/map?window=30d': tasteMap('30d'),
      'GET /api/taste/map?window=all': tasteMap('all'),
      'GET /api/taste/map?window=time': tasteMap('time'),
      'GET /api/taste/settings': defaultSettings,
      'GET /api/taste/map/timeline': {
        months: ['2025-11', '2025-12', '2026-01'],
        genres: { electronic: [0.2, 0.5, 1] },
        artists: { air: [0.2, 0.5, 1], boards: [0.1, 0.4, 0.8] },
        builtAt: '2026-01-31T00:00:00Z',
        status: 'ready',
      },
      'POST /api/taste/feedback': {
        ...defaultSettings,
        effect: {
          lifted: 1,
          hidden: 0,
          favouriteAdded: false,
          favouritesFull: false,
          ratingSentTo: [],
        },
      },
      'GET /api/requests/music/search?q=Boards+of+Canada': {
        configured: true,
        query: 'Boards of Canada',
        artists: [
          {
            id: 'art-boc',
            itemType: 'artist',
            title: 'Boards of Canada',
            artist: 'Boards of Canada',
            album: null,
            coverUrl: null,
            releaseDate: null,
            status: null,
            requestStatus: null,
            artistDiscoveryId: 'd-boc-resolved',
          },
        ],
        albums: [],
        tracks: [],
      },
      ...extra,
    };
  }

  beforeEach(() => {
    tasteMapCache.clear();
    tasteHiddenStore.setOwner(null);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('switches windows (30d, Lifetime, Timeline) and scrubs the Timeline slider', async () => {
    const { calls } = stubFetch(routes());
    const openMusicDetail = vi.fn();

    const { user } = renderWithProviders(
      <MusicTasteMapView csrfToken="csrf-map" userId={7} openMusicDetail={openMusicDetail} />,
    );

    await screen.findByRole('button', { name: 'Node Air' });

    await user.click(screen.getByRole('button', { name: '30 days' }));
    expect(screen.getByRole('button', { name: '30 days' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(calls.some((c) => c.url.includes('window=30d'))).toBe(true));

    await user.click(screen.getByRole('button', { name: 'Lifetime' }));
    expect(await screen.findByText("Every play you've recorded, brightest = most played.")).toBeTruthy();
    expect(calls.some((c) => c.url.includes('window=all'))).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Timeline' }));
    expect(await screen.findByText('Showing the 3 months ending Jan 2026.')).toBeTruthy();

    const slider = screen.getByRole('slider', { name: 'Scrub through time' });
    act(() => slider.focus());
    await user.keyboard('{ArrowUp}');
    expect(screen.getByText('Showing the 3 months ending Dec 2025.')).toBeTruthy();
    expect(slider.getAttribute('aria-valuetext')).toBe('December 2025');

    await user.keyboard('{Home}');
    expect(screen.getByText('Showing the 3 months ending Nov 2025.')).toBeTruthy();
    expect(slider.getAttribute('aria-valuetext')).toBe('November 2025');
  });

  it('opens an artist node directly via discoveryId or falls back to unified search for library-only artists', async () => {
    const { calls } = stubFetch(routes());
    const openMusicDetail = vi.fn();

    const { user } = renderWithProviders(
      <MusicTasteMapView csrfToken="csrf-map" userId={7} openMusicDetail={openMusicDetail} />,
    );

    await user.click(await screen.findByRole('button', { name: 'Node Air' }));
    const airCard = screen.getByRole('region', { name: 'Selected artist Air' });
    await user.click(within(airCard).getByRole('button', { name: 'Open artist' }));
    expect(openMusicDetail).toHaveBeenCalledWith('artist', 'd-air');
    expect(calls.some((c) => c.path === '/api/requests/music/search')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Node Boards of Canada' }));
    const bocCard = screen.getByRole('region', { name: 'Selected artist Boards of Canada' });
    await user.click(within(bocCard).getByRole('button', { name: 'Open artist' }));

    await waitFor(() =>
      expect(openMusicDetail).toHaveBeenCalledWith('artist', 'd-boc-resolved'),
    );
    expect(calls.some((c) => c.path === '/api/requests/music/search')).toBe(true);
  });

  it('sends artist and genre feedback with CSRF header and supports error retry', async () => {
    let failInitial = true;
    const { calls } = stubFetch(
      routes({
        'GET /api/taste/map?window=365d': () => {
          if (failInitial) return errorResponse(500, 'Map service unavailable');
          return tasteMap('365d');
        },
      }),
    );

    const { user } = renderWithProviders(
      <MusicTasteMapView csrfToken="csrf-map" userId={7} openMusicDetail={vi.fn()} />,
    );

    expect(await screen.findByText('Map service unavailable')).toBeTruthy();
    failInitial = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await user.click(await screen.findByRole('button', { name: 'Node Air' }));
    const airCard = screen.getByRole('region', { name: 'Selected artist Air' });
    await user.click(within(airCard).getByRole('button', { name: 'More like this' }));
    expect(await screen.findByText('Discover will lean toward Air')).toBeTruthy();

    const feedbackCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/taste/feedback',
    );
    expect(csrfHeader(feedbackCall?.init)).toBe('csrf-map');
    expect(parsedBody(feedbackCall?.init)).toEqual({ kind: 'more_artist', name: 'Air' });

    await user.click(screen.getByRole('button', { name: 'Island electronic' }));
    const genreCard = screen.getByRole('region', { name: 'Selected genre' });
    await user.click(within(genreCard).getByRole('button', { name: 'Hide' }));
    expect(await screen.findByText('Discover will skip electronic')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Island electronic' })).toBeNull();
  });
});
