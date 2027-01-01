// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  MusicArtistProfile as MusicArtistProfileData,
  MusicProfileAlbum,
  MusicProfileTrack,
} from '@homelobby/shared';
import { postMusicRequest } from '../../../../services';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { MusicArtistProfile } from '../../../music/artistProfile/MusicArtistProfile';
import { ProfileAlbumCard } from '../../../music/artistProfile/ProfileAlbumCard';
import { ProfileRequestButton } from '../../../music/artistProfile/ProfileRequestButton';

function csrfHeader(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get('x-csrf-token');
}

function parsedBody(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
}

const ALBUM_ONE: MusicProfileAlbum = {
  id: 'alb-1',
  title: 'Discovery',
  artist: 'Daft Punk',
  coverUrl: 'https://img.example/discovery.jpg',
  releaseDate: '2001-03-12',
  recordType: 'album',
  status: 'none',
  requestId: null,
  requestStatus: null,
  haveTracks: null,
  totalTracks: null,
  artistDiscoveryId: 'art-1',
};

const ALBUM_OWNED: MusicProfileAlbum = {
  id: 'alb-2',
  title: 'Homework',
  artist: 'Daft Punk',
  coverUrl: null,
  releaseDate: '1997-01-20',
  recordType: 'album',
  status: 'in_library',
  requestId: null,
  requestStatus: null,
  haveTracks: 16,
  totalTracks: 16,
  artistDiscoveryId: 'art-1',
};

const SINGLE_ONE: MusicProfileAlbum = {
  id: 'sgl-1',
  title: 'Get Lucky',
  artist: 'Daft Punk',
  coverUrl: null,
  releaseDate: '2013-04-19',
  recordType: 'single',
  status: 'none',
  requestId: null,
  requestStatus: null,
  haveTracks: null,
  totalTracks: null,
  artistDiscoveryId: 'art-1',
};

const COMPILATION_ONE: MusicProfileAlbum = {
  id: 'cmp-1',
  title: 'Musique Vol. 1',
  artist: 'Daft Punk',
  coverUrl: null,
  releaseDate: '2006-04-04',
  recordType: 'compilation',
  status: 'requested',
  requestId: 'req-9',
  requestStatus: 'pending',
  haveTracks: null,
  totalTracks: null,
  artistDiscoveryId: 'art-1',
};

const TRACK_ONE: MusicProfileTrack = {
  id: 'trk-1',
  title: 'One More Time',
  album: 'Discovery',
  durationSeconds: 320,
  status: 'none',
  requestId: null,
  requestStatus: null,
};

const PROFILE: MusicArtistProfileData = {
  artist: {
    name: 'Daft Punk',
    imageUrl: 'https://img.example/daft.jpg',
    imageCredit: 'Photo: Wikimedia Commons',
    discoveryId: 'art-1',
  },
  topTracks: [TRACK_ONE],
  discography: {
    albums: [ALBUM_ONE, ALBUM_OWNED],
    singlesEps: [SINGLE_ONE],
    compilations: [COMPILATION_ONE],
    libraryOnly: [
      { title: 'Alive 2007', year: 2007, status: 'in_library', haveTracks: 12, totalTracks: 12 },
    ],
  },
};

describe('ProfileRequestButton', () => {
  afterEach(() => {
    cleanup();
  });

  it('calls onRequest once when requestable and renders non-clickable chips when busy or non-requestable', async () => {
    const onRequest = vi.fn();
    const { user, rerender } = renderWithProviders(
      <ProfileRequestButton status="none" requestStatus={null} busy={false} onRequest={onRequest} />,
    );

    await user.click(screen.getByRole('button', { name: 'Request' }));
    expect(onRequest).toHaveBeenCalledTimes(1);

    rerender(
      <ProfileRequestButton status="none" requestStatus={null} busy onRequest={onRequest} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Processing')).toBeTruthy();

    rerender(
      <ProfileRequestButton
        status="requested"
        requestStatus="pending"
        busy={false}
        onRequest={onRequest}
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Pending approval')).toBeTruthy();

    rerender(
      <ProfileRequestButton status="in_library" requestStatus={null} busy={false} onRequest={onRequest} />,
    );
    expect(screen.getByText('In library')).toBeTruthy();
  });
});

describe('ProfileAlbumCard', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens the album window on card tap and requests without opening on button tap', async () => {
    const onOpen = vi.fn();
    const onRequest = vi.fn();
    const { user } = renderWithProviders(
      <ProfileAlbumCard
        album={ALBUM_ONE}
        status="none"
        busy={false}
        onOpen={onOpen}
        onRequest={onRequest}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'View album Discovery' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(ALBUM_ONE);
    expect(onRequest).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Request' }));
    expect(onRequest).toHaveBeenCalledTimes(1);
    expect(onRequest).toHaveBeenCalledWith(ALBUM_ONE);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('MusicArtistProfile', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function renderProfile(profile: MusicArtistProfileData = PROFILE) {
    const onOpenAlbum = vi.fn();
    const onChanged = vi.fn(async () => undefined);
    const result = renderWithProviders(
      <MusicArtistProfile
        profile={profile}
        onOpenAlbum={onOpenAlbum}
        onRequestCustom={async (input) => {
          await postMusicRequest(input, 'csrf-music');
          return true;
        }}
        onChanged={onChanged}
      />,
    );
    return { ...result, onOpenAlbum, onChanged };
  }

  it('renders sections, opens album detail from card, and shows empty state when artist has no releases', async () => {
    const { user, onOpenAlbum, rerender } = renderProfile();

    expect(screen.getByText('Photo: Wikimedia Commons')).toBeTruthy();
    expect(screen.getByText('Alive 2007')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'View album Discovery' }));
    expect(onOpenAlbum).toHaveBeenCalledWith('alb-1');

    rerender(
      <MusicArtistProfile
        profile={{
          artist: { name: 'Unknown', imageUrl: null, imageCredit: null, discoveryId: 'art-0' },
          topTracks: [],
          discography: { albums: [], singlesEps: [], compilations: [], libraryOnly: [] },
        }}
        onOpenAlbum={onOpenAlbum}
        onRequestCustom={vi.fn(async () => true)}
        onChanged={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.getByText('No releases found for this artist.')).toBeTruthy();
  });

  it('POSTs once per track request, blocks double submit while busy, flips to Requested, and refreshes profile', async () => {
    let resolvePost: ((res: Response) => void) | null = null;
    const { calls } = stubFetch({
      'POST /api/requests/music': () =>
        new Promise<Response>((resolve) => {
          resolvePost = resolve;
        }),
    });

    const { user, onChanged } = renderProfile();
    const trackRow = screen.getByText('One More Time').closest('li') as HTMLElement;
    const btn = within(trackRow).getByRole('button', { name: 'Request track One More Time' });

    await user.click(btn);
    expect(calls).toHaveLength(1);
    expect(csrfHeader(calls[0]?.init)).toBe('csrf-music');
    expect(parsedBody(calls[0]?.init)).toEqual({
      itemType: 'track',
      title: 'One More Time',
      artist: 'Daft Punk',
      album: 'Discovery',
      coverUrl: 'https://img.example/daft.jpg',
      releaseDate: null,
      foreignId: 'trk-1',
    });

    // Busy blocks double submit.
    const processing = within(trackRow).getByText('Processing');
    await user.click(processing);
    expect(calls).toHaveLength(1);

    resolvePost!(
      new Response(JSON.stringify({ ok: true, requestId: 'req-1', status: 'pending' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(await within(trackRow).findByText('Requested')).toBeTruthy();
    expect(within(trackRow).queryByRole('button', { name: 'Request track One More Time' })).toBeNull();
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it('requests a missing album from its card and requests all missing via Request N missing', async () => {
    const { calls } = stubFetch({
      'POST /api/requests/music': { ok: true, requestId: 'req-alb', status: 'pending' },
    });

    const { user, onChanged } = renderProfile();

    // Request all missing (Discovery + Get Lucky = 2 missing releases).
    await user.click(screen.getByRole('button', { name: 'Request 2 missing' }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(parsedBody(calls[0]?.init)).toMatchObject({ itemType: 'album', foreignId: 'alb-1' });
    expect(parsedBody(calls[1]?.init)).toMatchObject({ itemType: 'album', foreignId: 'sgl-1' });
    expect(csrfHeader(calls[0]?.init)).toBe('csrf-music');
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: /Request .* missing/ })).toBeNull();
  });

  it('handles 409 already_requested by flipping to Requested and showing the server message', async () => {
    stubFetch({
      'POST /api/requests/music': () =>
        new Response(
          JSON.stringify({ code: 'already_requested', error: 'Already requested on TrackSeerr.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    const { user, onChanged } = renderProfile();
    const albumCard = screen.getByRole('button', { name: 'View album Discovery' }).closest('article') as HTMLElement;
    await user.click(within(albumCard).getByRole('button', { name: 'Request' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Already requested on TrackSeerr.');
    expect((await within(albumCard).findAllByText('Requested')).length).toBeGreaterThan(0);
    expect(within(albumCard).queryByRole('button', { name: 'Request' })).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('shows error and keeps Request button enabled on 500 failure', async () => {
    const { calls } = stubFetch({
      'POST /api/requests/music': () => errorResponse(500, 'TrackSeerr unavailable'),
    });

    const { user, onChanged } = renderProfile();
    const trackRow = screen.getByText('One More Time').closest('li') as HTMLElement;
    await user.click(within(trackRow).getByRole('button', { name: 'Request track One More Time' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('TrackSeerr unavailable');
    const retryBtn = within(trackRow).getByRole('button', {
      name: 'Request track One More Time',
    }) as HTMLButtonElement;
    expect(retryBtn.disabled).toBe(false);
    expect(onChanged).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });
});
