// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FavoriteArtist, IssueProviderInfo, MusicDetailResponse } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { postMusicRequest } from '../../../services';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { favoriteArtistsStore } from '../../music/favoriteArtistsStore';
import { MusicDetailModal, type MusicDetailData } from '../../views/requests/MusicDetailModal';

const TRACKSEERR_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'trackseerr',
  label: 'Music',
  domain: 'music',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  issueTypes: [
    { id: 'wrong_track', label: 'Wrong track' },
    { id: 'bad_quality', label: 'Bad quality' },
  ],
  detailFields: [],
  maxMessageLength: 300,
};

const ALBUM_DETAIL: MusicDetailData = {
  kind: 'album',
  id: 'alb-1',
  title: 'Discovery',
  artist: 'Daft Punk',
  artistDiscoveryId: 'art-1',
  coverUrl: null,
  releaseDate: '2001-03-12',
  status: null,
  tracks: [
    {
      id: 'trk-1',
      title: 'One More Time',
      trackNumber: 1,
      durationSeconds: 320,
      status: null,
    },
    {
      id: 'trk-2',
      title: 'Aerodynamic',
      trackNumber: 2,
      durationSeconds: 207,
      status: 'available',
    },
  ],
  albums: [],
};

const ARTIST_DETAIL: MusicDetailResponse = {
  kind: 'artist',
  id: 'art-1',
  title: 'Daft Punk',
  artist: null,
  coverUrl: null,
  releaseDate: null,
  status: null,
  tracks: [],
  albums: [
    {
      id: 'alb-1',
      itemType: 'album',
      title: 'Discovery',
      artist: 'Daft Punk',
      album: 'Discovery',
      coverUrl: null,
      releaseDate: '2001-03-12',
      status: null,
      requestStatus: null,
      albumDiscoveryId: 'alb-1',
      artistDiscoveryId: 'art-1',
    },
  ],
};

function renderMusicModal(options: {
  readonly detail?: MusicDetailData;
  readonly onOpenArtist?: (artistId: string) => void;
  readonly onRequestCustom?: MusicDetailModalPropsOverrides['onRequestCustom'];
} = {}) {
  const onOpenArtist = options.onOpenArtist ?? vi.fn();
  const onRequestCustom =
    options.onRequestCustom ??
    (async (input) => {
      await postMusicRequest(input, 'csrf-1');
      return true;
    });

  const result = renderWithProviders(
    <FeaturesProvider available={new Set(['music', 'music_library', 'issues'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialIssueProviders={[TRACKSEERR_ISSUE_PROVIDER]}
        initialQuotas={[]}
        skipFetch
      >
        <MusicDetailModal
          open
          detail={options.detail ?? ALBUM_DETAIL}
          loading={false}
          error={null}
          requestingId={null}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onOpenAlbum={vi.fn()}
          onOpenArtist={onOpenArtist}
          onRequestDiscoveryItem={vi.fn(async () => undefined)}
          onRequestCustom={onRequestCustom}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );

  return { ...result, onOpenArtist };
}

interface MusicDetailModalPropsOverrides {
  readonly onRequestCustom?: (
    input: Parameters<typeof postMusicRequest>[0],
    key: string,
  ) => Promise<boolean>;
}

describe('MusicDetailModal title-window interactions', () => {
  beforeEach(() => {
    favoriteArtistsStore.reset();
  });

  afterEach(() => {
    favoriteArtistsStore.reset();
    vi.unstubAllGlobals();
  });

  it('album window opens with title, artist, tracklist, and request action', () => {
    stubFetch({
      'GET /api/requests/music/store-links': { links: [] },
    });
    renderMusicModal();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('heading', { name: 'Discovery' }).length).toBeGreaterThan(0);
    expect(within(dialog).getByText('One More Time')).toBeTruthy();
    expect(within(dialog).getByText('Aerodynamic')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Request album Discovery' })).toBeTruthy();
  });

  it('open artist from album invokes onOpenArtist', async () => {
    stubFetch({
      'GET /api/requests/music/store-links': { links: [] },
    });
    const { user, onOpenArtist } = renderMusicModal();

    await user.click(screen.getByRole('button', { name: 'Open artist Daft Punk' }));
    expect(onOpenArtist).toHaveBeenCalledWith('art-1');

    await user.click(screen.getByRole('button', { name: 'View artist' }));
    expect(onOpenArtist).toHaveBeenCalledTimes(2);
    expect(onOpenArtist).toHaveBeenLastCalledWith('art-1');
  });

  it('report issue for a track opens ReportIssueModal with the track target', async () => {
    stubFetch({
      'GET /api/requests/music/store-links': { links: [] },
    });
    const { user } = renderMusicModal();

    const trackRow = screen.getByText('One More Time').closest('li') as HTMLElement;
    expect(trackRow).toBeTruthy();
    await user.click(within(trackRow).getByRole('button', { name: 'Report issue' }));

    const dialogs = await screen.findAllByRole('dialog');
    const reportDialog = dialogs.find(
      (d) => within(d).queryByRole('heading', { name: 'Report issue' }) !== null,
    );
    expect(reportDialog).toBeTruthy();
    expect(within(reportDialog!).getByText('One More Time')).toBeTruthy();
  });

  it('favourite/save toggles for an artist', async () => {
    const otherArtist: FavoriteArtist = {
      name: 'Radiohead',
      deezerId: '399',
      imageUrl: '',
      rating: 5,
    };
    let savedArtists: FavoriteArtist[] = [otherArtist];
    const makeFavoritesResponse = () => ({
      configured: true,
      accountLinked: true,
      artists: savedArtists,
      onboardingDone: true,
      shareRatings: false,
      ratingServers: [],
    });

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase();
      const pathname = new URL(url, 'http://localhost').pathname;

      if (method === 'GET' && pathname === '/api/requests/music/artist-profile') {
        return new Response(JSON.stringify({ error: 'Not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'GET' && pathname === '/api/requests/music/store-links') {
        return new Response(JSON.stringify({ links: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'GET' && pathname === '/api/requests/music/concerts/artist') {
        return new Response(JSON.stringify({ configured: false, shows: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'GET' && pathname === '/api/account/music/favorite-artists') {
        return new Response(JSON.stringify(makeFavoritesResponse()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'PUT' && pathname === '/api/account/music/favorite-artists') {
        const body = JSON.parse(String(init?.body)) as {
          readonly artists: readonly FavoriteArtist[];
        };
        savedArtists = [...body.artists];
        return new Response(JSON.stringify(makeFavoritesResponse()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${pathname}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { user } = renderMusicModal({ detail: ARTIST_DETAIL });

    await user.click(await screen.findByRole('button', { name: 'Favourite Daft Punk' }));

    await waitFor(() => {
      expect(savedArtists.some((a) => a.name === 'Daft Punk')).toBe(true);
    });
    const removeBtn = await screen.findByRole('button', {
      name: 'Remove Daft Punk from favourites',
    });

    await user.click(removeBtn);

    await waitFor(() => {
      expect(savedArtists.some((a) => a.name === 'Daft Punk')).toBe(false);
    });
    expect(await screen.findByRole('button', { name: 'Favourite Daft Punk' })).toBeTruthy();
  });

  it('row-tool track Request submits track request and flips to disabled requested state', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/music/store-links': { links: [] },
      'POST /api/requests/music': { ok: true, requestId: 'req-trk-1', status: 'pending' },
      'GET /api/account/summary': {
        user: {
          id: 1,
          plexId: null,
          username: 'alice',
          email: null,
          thumb: null,
          role: 'user',
        },
        quotas: [],
        integrations: {},
      },
    });

    const { user } = renderMusicModal();

    await user.click(screen.getByRole('button', { name: 'Request track One More Time' }));

    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'POST' && c.path === '/api/requests/music')).toHaveLength(1);
    });
    const postCall = calls.find((c) => c.method === 'POST' && c.path === '/api/requests/music')!;
    expect(JSON.parse(String(postCall.init?.body))).toEqual({
      itemType: 'track',
      title: 'One More Time',
      artist: 'Daft Punk',
      album: 'Discovery',
      coverUrl: null,
      releaseDate: '2001-03-12',
      foreignId: 'trk-1',
    });

    const requestedBtn = (await screen.findByRole('button', {
      name: 'Track One More Time requested',
    })) as HTMLButtonElement;
    expect(requestedBtn.disabled).toBe(true);
  });
});
