// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FavoriteArtist,
  IssueProviderInfo,
  MusicDiscoveryItem,
  MusicLibraryAlbum,
  MusicLibraryArtist,
  MusicLibraryTrack,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { clearOnboardingCardsCache } from '../../../../onboarding/useOnboardingCards';
import { errorResponse, renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { MusicCoverCard, musicFeedbackMenuItems } from '../../../media/MusicCoverCard';
import { favoriteArtistsStore } from '../../../music/favoriteArtistsStore';
import { MusicLibraryView } from '../../../views/MusicLibraryView';
import {
  MusicLibraryAlbumCard,
  MusicLibraryAlbumModal,
  MusicLibraryArtistCard,
  MusicLibraryArtistModal,
  MusicLibraryGrid,
  MusicLibraryTrackList,
} from '../../../views/musicLibrary/MusicLibraryParts';

const ALL_FEATURES = new Set(['music', 'music_library', 'issues']);

const MUSIC_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'books',
  label: 'Library',
  domain: 'books',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  issueTypes: [{ id: 'corrupt_file', label: 'Bad track' }],
  detailFields: [],
  maxMessageLength: 300,
};

const ALBUM_1: MusicLibraryAlbum = {
  sourceId: 'navidrome',
  id: 'alb-1',
  title: 'Abbey Road',
  artist: 'The Beatles',
  artistId: 'art-1',
  year: 1969,
  genres: ['Rock'],
  trackCount: 2,
  durationSeconds: 442,
  musicBrainzId: null,
  coverUrl: null,
};

const ALBUM_2: MusicLibraryAlbum = {
  sourceId: 'navidrome',
  id: 'alb-2',
  title: 'Blue Lines',
  artist: 'Massive Attack',
  artistId: 'art-2',
  year: 1991,
  genres: ['Trip Hop'],
  trackCount: 1,
  durationSeconds: 240,
  musicBrainzId: null,
  coverUrl: null,
};

const ARTIST_1: MusicLibraryArtist = {
  sourceId: 'navidrome',
  id: 'art-1',
  name: 'The Beatles',
  albumCount: 1,
  musicBrainzId: null,
  coverUrl: null,
};

const TRACKS: readonly MusicLibraryTrack[] = [
  {
    id: 'trk-1',
    title: 'Come Together',
    trackNumber: 1,
    discNumber: 1,
    durationSeconds: 259,
    artist: 'The Beatles',
  },
  {
    id: 'trk-2',
    title: 'Something',
    trackNumber: 2,
    discNumber: 1,
    durationSeconds: 183,
    artist: null,
  },
];

function csrfHeader(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get('x-csrf-token');
}

function renderLibraryView() {
  return renderWithProviders(
    <FeaturesProvider available={ALL_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-lib"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialIssueProviders={[MUSIC_ISSUE_PROVIDER]}
        initialQuotas={[]}
        skipFetch
      >
        <MusicLibraryView csrfToken="csrf-lib" />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

describe('MusicLibraryView and MusicLibraryParts', () => {
  let savedFavorites: FavoriteArtist[];

  function baseRoutes(extra: FetchRoutes = {}): FetchRoutes {
    return {
      'GET /api/onboarding/cards?placement=music-library': { cards: [] },
      'GET /api/music-library/albums?sort=recent&limit=24': {
        configured: true,
        items: [ALBUM_1],
        hasMore: true,
      },
      'GET /api/music-library/albums?sort=recent&page=1&limit=24': {
        configured: true,
        items: [ALBUM_2],
        hasMore: false,
      },
      'GET /api/music-library/albums?sort=name&limit=24': {
        configured: true,
        items: [ALBUM_1, ALBUM_2],
        hasMore: false,
      },
      'GET /api/music-library/albums?sort=recent&q=blue&limit=24': {
        configured: true,
        items: [ALBUM_2],
        hasMore: false,
      },
      'GET /api/music-library/albums?sort=recent&q=zzz&limit=24': {
        configured: true,
        items: [],
        hasMore: false,
      },
      'GET /api/music-library/artists?limit=24': {
        configured: true,
        items: [ARTIST_1],
        hasMore: false,
      },
      'GET /api/music-library/artists?q=beat&limit=24': {
        configured: true,
        items: [ARTIST_1],
        hasMore: false,
      },
      'GET /api/music-library/navidrome/albums/alb-1': {
        album: ALBUM_1,
        tracks: TRACKS,
      },
      'GET /api/music-library/navidrome/artists/art-1': {
        artist: ARTIST_1,
        albums: [ALBUM_1],
      },
      'GET /api/account/music/favorite-artists': () => ({
        configured: true,
        accountLinked: true,
        artists: savedFavorites,
        onboardingDone: true,
        shareRatings: false,
        ratingServers: [],
      }),
      'PUT /api/account/music/favorite-artists': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body)) as { readonly artists: readonly FavoriteArtist[] };
        savedFavorites = [...body.artists];
        return {
          configured: true,
          accountLinked: true,
          artists: savedFavorites,
          onboardingDone: true,
          shareRatings: false,
          ratingServers: [],
        };
      },
      ...extra,
    };
  }

  beforeEach(() => {
    savedFavorites = [];
    favoriteArtistsStore.reset();
    clearOnboardingCardsCache();
  });

  afterEach(() => {
    favoriteArtistsStore.reset();
    clearOnboardingCardsCache();
    cleanup();
    vi.unstubAllGlobals();
  });

  it('loads recent albums, switches tabs (Albums A-Z, Artists A-Z), paginates, searches, and refreshes', async () => {
    const { calls } = stubFetch(baseRoutes());
    const { user } = renderLibraryView();

    expect(await screen.findByRole('button', { name: 'View album Abbey Road' })).toBeTruthy();

    // Load more appends page 1 and hides the button when hasMore becomes false.
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('button', { name: 'View album Blue Lines' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

    // Switch to Albums A-Z.
    await user.click(screen.getByRole('tab', { name: 'Albums A-Z' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.url === '/api/music-library/albums?sort=name&limit=24'),
      ).toBe(true),
    );

    // Switch to Artists A-Z and verify search placeholder updates.
    await user.click(screen.getByRole('tab', { name: 'Artists A-Z' }));
    expect(await screen.findByRole('button', { name: 'View artist The Beatles' })).toBeTruthy();
    const searchInput = screen.getByLabelText('Search the music library') as HTMLInputElement;
    expect(searchInput.placeholder).toBe('Search artists…');

    // Search artists (debounced 300ms).
    await user.type(searchInput, 'beat');
    await waitFor(
      () =>
        expect(
          calls.some((c) => c.url === '/api/music-library/artists?q=beat&limit=24'),
        ).toBe(true),
      { timeout: 1500 },
    );

    // Switch back to Recently added, clear & search albums, and test empty search result.
    await user.click(screen.getByRole('tab', { name: 'Recently added' }));
    await user.clear(searchInput);
    await user.type(searchInput, 'blue');
    await waitFor(
      () =>
        expect(
          calls.some((c) => c.url === '/api/music-library/albums?sort=recent&q=blue&limit=24'),
        ).toBe(true),
      { timeout: 1500 },
    );
    expect(await screen.findByRole('button', { name: 'View album Blue Lines' })).toBeTruthy();

    await user.clear(searchInput);
    await user.type(searchInput, 'zzz');
    expect(
      await screen.findByText('Nothing in the music library matches your search.', {}, { timeout: 1500 }),
    ).toBeTruthy();

    // Refresh button re-fetches current query.
    const countBeforeRefresh = calls.filter(
      (c) => c.url === '/api/music-library/albums?sort=recent&q=zzz&limit=24',
    ).length;
    await user.click(screen.getByRole('button', { name: 'Refresh music library' }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.url === '/api/music-library/albums?sort=recent&q=zzz&limit=24')
          .length,
      ).toBe(countBeforeRefresh + 1),
    );
  });

  it('opens album window from card, navigates to artist window, favourites artist, and navigates back to album', async () => {
    const { calls } = stubFetch(baseRoutes());
    const { user } = renderLibraryView();

    await user.click(await screen.findByRole('button', { name: 'View album Abbey Road' }));

    const albumDialog = await screen.findByRole('dialog');
    expect(within(albumDialog).getByRole('heading', { name: 'Abbey Road' })).toBeTruthy();
    expect(await within(albumDialog).findByText('Come Together')).toBeTruthy();
    expect(within(albumDialog).getByText('Something')).toBeTruthy();

    // Open artist from album modal.
    await user.click(within(albumDialog).getByRole('button', { name: 'View artist The Beatles' }));

    const artistDialog = await screen.findByRole('dialog');
    expect(within(artistDialog).getByRole('heading', { name: 'The Beatles' })).toBeTruthy();
    expect(await within(artistDialog).findByRole('button', { name: 'View album Abbey Road' })).toBeTruthy();

    // Favourite artist via TitleToolRow sends PUT with x-csrf-token.
    await user.click(await within(artistDialog).findByRole('button', { name: 'Favourite The Beatles' }));
    await waitFor(() => expect(savedFavorites.some((a) => a.name === 'The Beatles')).toBe(true));
    const putFav = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/account/music/favorite-artists',
    );
    expect(csrfHeader(putFav?.init)).toBe('csrf-lib');

    // Open album back from artist modal's Tracks button.
    await user.click(within(artistDialog).getByRole('button', { name: 'View album Abbey Road' }));
    const reopenedAlbum = await screen.findByRole('dialog');
    expect(await within(reopenedAlbum).findByText('Come Together')).toBeTruthy();

    // Close modal.
    await user.click(within(reopenedAlbum).getByRole('button', { name: 'Close album details' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows unconfigured, empty, initial error, and detail error states', async () => {
    stubFetch(
      baseRoutes({
        'GET /api/music-library/albums?sort=recent&limit=24': {
          configured: false,
          items: [],
          hasMore: false,
        },
      }),
    );
    renderLibraryView();
    expect(await screen.findByText('No music library is available.')).toBeTruthy();

    cleanup();
    vi.unstubAllGlobals();

    stubFetch(
      baseRoutes({
        'GET /api/music-library/albums?sort=recent&limit=24': () =>
          errorResponse(500, 'Navidrome unreachable'),
      }),
    );
    renderLibraryView();
    expect((await screen.findByRole('alert')).textContent).toContain('Navidrome unreachable');

    cleanup();
    vi.unstubAllGlobals();

    stubFetch(
      baseRoutes({
        'GET /api/music-library/navidrome/albums/alb-1': () =>
          errorResponse(500, 'Tracks missing'),
      }),
    );
    const third = renderLibraryView();
    await third.user.click(await screen.findByRole('button', { name: 'View album Abbey Road' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Tracks missing');
  });

  it('supports MusicLibraryParts standalone card/modal callbacks', async () => {
    const onOpenAlbum = vi.fn();
    const onOpenArtist = vi.fn();
    const onClose = vi.fn();

    const { user, rerender } = renderWithProviders(
      <FeaturesProvider available={ALL_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-lib"
          userId={1}
          username="alice"
          isAdmin={false}
          navigate={vi.fn()}
          initialIssueProviders={[MUSIC_ISSUE_PROVIDER]}
          initialQuotas={[]}
          skipFetch
        >
          <MusicLibraryGrid
            items={[ALBUM_1]}
            gridClass="grid"
            keyOf={(a) => a.id}
            render={(a) => <MusicLibraryAlbumCard album={a} onOpen={onOpenAlbum} inLibrary />}
          />
          <MusicLibraryArtistCard artist={ARTIST_1} onOpen={onOpenArtist} inLibrary />
          <MusicLibraryTrackList tracks={TRACKS} album={ALBUM_1} csrfToken="csrf-lib" focusTrackId="trk-1" />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'View album Abbey Road' }));
    await user.click(screen.getByRole('button', { name: 'View artist The Beatles' }));
    expect(onOpenAlbum).toHaveBeenCalledWith(ALBUM_1);
    expect(onOpenArtist).toHaveBeenCalledWith(ARTIST_1);
    expect(screen.getByText('Reported')).toBeTruthy();

    rerender(
      <FeaturesProvider available={ALL_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-lib"
          userId={1}
          username="alice"
          isAdmin={false}
          navigate={vi.fn()}
          initialIssueProviders={[MUSIC_ISSUE_PROVIDER]}
          initialQuotas={[]}
          skipFetch
        >
          <MusicLibraryAlbumModal
            album={ALBUM_1}
            tracks={[]}
            loading={false}
            error={null}
            onOpenArtist={onOpenArtist}
            onClose={onClose}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByText('No tracks listed.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close album details' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <FeaturesProvider available={ALL_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-lib"
          userId={1}
          username="alice"
          isAdmin={false}
          navigate={vi.fn()}
          initialIssueProviders={[MUSIC_ISSUE_PROVIDER]}
          initialQuotas={[]}
          skipFetch
        >
          <MusicLibraryArtistModal
            artist={ARTIST_1}
            albums={[]}
            loading={false}
            error="Albums failed"
            onOpenAlbum={onOpenAlbum}
            onClose={onClose}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Albums failed');
  });
});

describe('MusicCoverCard', () => {
  afterEach(() => {
    cleanup();
  });

  const baseAlbum: MusicDiscoveryItem = {
    id: 'alb-1',
    itemType: 'album',
    title: 'Discovery',
    artist: 'Daft Punk',
    album: 'Discovery',
    coverUrl: null,
    releaseDate: '2001-03-12',
    status: null,
    requestStatus: null,
    albumDiscoveryId: 'd-alb-1',
    artistDiscoveryId: 'd-art-1',
    genres: ['electronic', 'french house'],
  };

  it('opens album/artist windows from card click and opens artist without bubbling from artist link', async () => {
    const onOpenDetail = vi.fn();
    const onOpenArtist = vi.fn();

    const { user, rerender } = renderWithProviders(
      <MusicCoverCard
        item={baseAlbum}
        onOpenDetail={onOpenDetail}
        onOpenArtist={onOpenArtist}
        inLibrary
      />,
    );

    expect(screen.getByRole('img', { name: 'In library' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'View artist Daft Punk' }));
    expect(onOpenArtist).toHaveBeenCalledWith('d-art-1');
    expect(onOpenDetail).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'View album details for Discovery' }));
    expect(onOpenDetail).toHaveBeenCalledWith('album', 'd-alb-1');

    rerender(
      <MusicCoverCard
        item={{
          ...baseAlbum,
          id: 'art-1',
          itemType: 'artist',
          title: 'Daft Punk',
          albumDiscoveryId: null,
          artistDiscoveryId: 'd-art-1',
        }}
        onOpenDetail={onOpenDetail}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'View artist details for Daft Punk' }));
    expect(onOpenDetail).toHaveBeenCalledWith('artist', 'd-art-1');

    // Track with no discovery ids renders as non-clickable card.
    rerender(
      <MusicCoverCard
        item={{
          ...baseAlbum,
          id: 'trk-9',
          itemType: 'track',
          title: 'Short Circuit',
          albumDiscoveryId: null,
          artistDiscoveryId: null,
          status: 'requested',
        }}
        onOpenDetail={onOpenDetail}
        inLibrary
      />,
    );
    expect(screen.getByRole('img', { name: 'Requested' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /View/ })).toBeNull();
  });

  it('builds feedback menu items and dispatches feedback callbacks', () => {
    const onFeedback = vi.fn();
    const items = musicFeedbackMenuItems(baseAlbum, onFeedback);
    expect(items.map((i) => i.label)).toEqual([
      'More like Daft Punk',
      'Not for me',
      'Hide Electronic',
      'Hide French House',
    ]);
    items[0]?.onSelect();
    items[1]?.onSelect();
    items[2]?.onSelect();
    expect(onFeedback).toHaveBeenNthCalledWith(1, 'more_artist');
    expect(onFeedback).toHaveBeenNthCalledWith(2, 'hide_artist');
    expect(onFeedback).toHaveBeenNthCalledWith(3, 'hide_genre', 'electronic');
  });
});
