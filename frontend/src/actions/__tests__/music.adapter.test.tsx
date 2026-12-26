import { EMPTY_TITLE_LINKS, EMPTY_WATCHLIST } from '../emptyApis';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type MusicDetailResponse,
  type MusicDiscoveryItem,
  type MusicLibraryAlbum,
  type MusicLibraryArtist,
  type MusicLibraryTrack,
  type QuotaGroup,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { ToastProvider } from '../../components/ui';
import { favoriteArtistsStore } from '../../components/music/favoriteArtistsStore';
import { MusicCoverCard } from '../../components/media';
import {
  MusicLibraryAlbumModal,
  MusicLibraryArtistModal,
} from '../../components/views/musicLibrary/MusicLibraryParts';
import { MusicDetailModal } from '../../components/views/requests/MusicDetailModal';
import { PlaylistTrackList } from '../../components/views/requests/PlaylistTrackList';
import {
  createDefaultDetailRegistry,
  musicLibraryAlbumRef,
  musicLibraryArtistRef,
} from '../../detail';
import { createDefaultSearchRegistry, type SearchRenderContext } from '../../search';
import {
  TitleActionsProvider,
  createDefaultTitleActionRegistry,
  musicAdapter,
  musicDetailActionTarget,
  musicDetailTrackActionTarget,
  musicLibraryAlbumActionTarget,
  musicLibraryArtistActionTarget,
  musicLibraryTrackActionTarget,
  playlistTrackActionTarget,
  type TitleActionContext,
} from '../index';

const DISCOVERY_ALBUM: MusicDiscoveryItem = {
  id: 'alb-1',
  itemType: 'album',
  title: 'Discovery',
  artist: 'Daft Punk',
  album: 'Discovery',
  coverUrl: 'https://example.com/discovery.jpg',
  releaseDate: '2001-03-12',
  status: null,
  requestStatus: null,
  albumDiscoveryId: 'alb-1',
  artistDiscoveryId: 'art-1',
  genres: ['electronic', 'french house'],
};

const DISCOVERY_ARTIST: MusicDiscoveryItem = {
  id: 'art-1',
  itemType: 'artist',
  title: 'Daft Punk',
  artist: 'Daft Punk',
  album: null,
  coverUrl: 'https://example.com/daft.jpg',
  releaseDate: null,
  status: null,
  requestStatus: null,
  artistDiscoveryId: 'art-1',
  genres: ['electronic'],
};

const LIBRARY_ALBUM: MusicLibraryAlbum = {
  sourceId: 'navidrome',
  id: 'nd-alb-1',
  title: 'Homework',
  artist: 'Daft Punk',
  artistId: 'nd-art-1',
  year: 1997,
  genres: ['Electronic'],
  trackCount: 16,
  durationSeconds: 4433,
  musicBrainzId: null,
  coverUrl: '/api/music-library/navidrome/cover/al-1',
};

const CUSTOM_SOURCE_ALBUM: MusicLibraryAlbum = {
  ...LIBRARY_ALBUM,
  sourceId: 'custom-subsonic',
  id: 'cs-alb-9',
};

const LIBRARY_ARTIST: MusicLibraryArtist = {
  sourceId: 'navidrome',
  id: 'nd-art-1',
  name: 'Daft Punk',
  albumCount: 4,
  musicBrainzId: null,
  coverUrl: '/api/music-library/navidrome/cover/ar-1',
};

const LIBRARY_TRACK: MusicLibraryTrack = {
  id: 'nd-trk-1',
  title: 'Around the World',
  trackNumber: 7,
  discNumber: 1,
  durationSeconds: 429,
  artist: 'Daft Punk',
};

const ALBUM_DETAIL: MusicDetailResponse & { readonly artistDiscoveryId?: string | null } = {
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

const MUSIC_QUOTAS: readonly QuotaGroup[] = [
  {
    integration: 'trackseerr',
    label: 'Music',
    source: 'native',
    icon: 'music',
    buckets: [
      {
        kind: 'albums',
        label: 'Albums',
        bucket: { limit: 10, used: 3, remaining: 7, days: 7, restricted: false },
      },
      {
        kind: 'tracks',
        label: 'Tracks',
        bucket: { limit: 50, used: 10, remaining: 40, days: 7, restricted: false },
      },
    ],
  },
];

function makeContext(overrides: Partial<TitleActionContext> = {}): TitleActionContext {
  return {
    csrfToken: 'csrf-token',
    userId: 1,
    isAdmin: false,
    featureAvailable: () => true,
    saved: {
      items: [],
      isSaved: () => false,
      isBusy: () => false,
      toggle: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    },
    ereaders: {
      smtpConfigured: false,
      devices: [],
      send: vi.fn().mockResolvedValue({ ok: true }),
    },
    quotas: {
      groups: MUSIC_QUOTAS,
      get: (integration, kind) => {
        const group = MUSIC_QUOTAS.find((g) => g.integration === integration);
        const bucket = group?.buckets.find((b) => b.kind === kind);
        return bucket
          ? { integration, kind, label: bucket.label, bucket: bucket.bucket }
          : null;
      },
      refresh: vi.fn().mockResolvedValue(undefined),
    },
    issueProviders: [],
    titleLinks: EMPTY_TITLE_LINKS,
    watchlist: EMPTY_WATCHLIST,
    mediaBackend: null,
    openDetail: vi.fn(),
    navigate: vi.fn(),
    toast: {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    },
    openReportIssue: vi.fn(),
    ...overrides,
  };
}

function renderWithProviders(node: JSX.Element, csrfToken: string | null = 'csrf-token'): string {
  return renderToStaticMarkup(
    <FeaturesProvider
      available={
        new Set([
          FEATURE_IDS.music,
          FEATURE_IDS.musicLibrary,
          FEATURE_IDS.issues,
        ])
      }
    >
      <ToastProvider>
        <TitleActionsProvider
          csrfToken={csrfToken}
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          initialQuotas={MUSIC_QUOTAS}
          skipFetch
        >
          {node}
        </TitleActionsProvider>
      </ToastProvider>
    </FeaturesProvider>,
  );
}

describe('musicAdapter', () => {
  beforeEach(() => {
    favoriteArtistsStore.reset();
  });

  it('provides request (with quota), open-artist, taste-feedback, report-issue, and copy-link on the window surface for an album detail', async () => {
    const onRequestAlbum = vi.fn().mockResolvedValue(undefined);
    const onFeedback = vi.fn();
    const ctx = makeContext();
    const registry = createDefaultTitleActionRegistry();

    const target = musicDetailActionTarget(
      { ...ALBUM_DETAIL, genres: ['electronic', 'french house'] },
      {
        onRequestAlbum,
        onFeedback,
      },
    );

    const windowActions = registry.resolve(target, 'window', ctx);
    expect(windowActions.map((a) => a.id)).toEqual([
      'request',
      'open-artist',
      'taste-feedback',
      'report-issue',
      'copy-link',
    ]);
    const req = windowActions.find((a) => a.id === 'request');
    expect(req?.quota).toEqual({ integration: 'trackseerr', kind: 'albums' });

    await req?.onRun?.();
    expect(onRequestAlbum).toHaveBeenCalledTimes(1);
    expect(ctx.quotas.refresh).toHaveBeenCalled();

    const taste = windowActions.find((a) => a.id === 'taste-feedback');
    expect(taste?.menuItems?.map((m) => m.label)).toEqual([
      'More like Daft Punk',
      'Not for me',
      'Hide Electronic',
      'Hide French House',
    ]);
    taste?.menuItems?.[0]?.onSelect();
    expect(onFeedback).toHaveBeenCalledWith('more_artist', undefined);
    taste?.menuItems?.[2]?.onSelect();
    expect(onFeedback).toHaveBeenCalledWith('hide_genre', 'electronic');
  });

  it('provides open-artist and music_library_item report-issue for owned library albums from any source', () => {
    const ctx = makeContext();
    const registry = createDefaultTitleActionRegistry();

    for (const album of [LIBRARY_ALBUM, CUSTOM_SOURCE_ALBUM]) {
      const target = musicLibraryAlbumActionTarget(album);

      const windowActions = registry.resolve(target, 'window', ctx);
      expect(windowActions.map((a) => a.id)).toEqual(['open-artist', 'report-issue', 'copy-link']);
      windowActions[0]?.onRun?.();
      expect(ctx.openDetail).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'music-library',
          kind: 'artist',
          id: `${album.sourceId}:${album.artistId}`,
        }),
      );

      windowActions[1]?.onRun?.();
      expect(ctx.openReportIssue).toHaveBeenCalledWith({
        provider: 'books',
        target: {
          kind: 'music_library_item',
          id: `album:${album.sourceId}:${album.id}`,
          title: album.title,
          subtitle: album.artist,
          posterUrl: album.coverUrl,
        },
      });
    }

    // Artist window report-issue targets music_library_item with artist:<sourceId>:<artistId>
    const artistTarget = musicLibraryArtistActionTarget(LIBRARY_ARTIST);
    const artistActions = registry.resolve(artistTarget, 'window', ctx);
    artistActions.find((a) => a.id === 'report-issue')?.onRun?.();
    expect(ctx.openReportIssue).toHaveBeenCalledWith({
      provider: 'books',
      target: {
        kind: 'music_library_item',
        id: `artist:${LIBRARY_ARTIST.sourceId}:${LIBRARY_ARTIST.id}`,
        title: LIBRARY_ARTIST.name,
        subtitle: LIBRARY_ARTIST.name,
        posterUrl: LIBRARY_ARTIST.coverUrl,
      },
    });

    // Track row report-issue with album produces track:<sourceId>:<albumId>:<trackId> and album coverUrl
    const trackTarget = musicLibraryTrackActionTarget(LIBRARY_TRACK, LIBRARY_ALBUM);
    const rowTools = registry.resolve(trackTarget, 'row-tools', ctx);
    expect(rowTools.map((a) => a.id)).toEqual(['report-issue']);
    rowTools[0]?.onRun?.();
    expect(ctx.openReportIssue).toHaveBeenCalledWith({
      provider: 'books',
      target: {
        kind: 'music_library_item',
        id: `track:${LIBRARY_ALBUM.sourceId}:${LIBRARY_ALBUM.id}:${LIBRARY_TRACK.id}`,
        title: 'Around the World',
        subtitle: 'Daft Punk · Homework',
        posterUrl: LIBRARY_ALBUM.coverUrl,
      },
    });

    // Track row report-issue without album keeps legacy id
    const orphanTrackTarget = musicLibraryTrackActionTarget(LIBRARY_TRACK);
    const orphanTools = registry.resolve(orphanTrackTarget, 'row-tools', ctx);
    orphanTools[0]?.onRun?.();
    expect(ctx.openReportIssue).toHaveBeenCalledWith({
      provider: 'books',
      target: {
        kind: 'music_library_item',
        id: LIBRARY_TRACK.id,
        title: 'Around the World',
        subtitle: 'Daft Punk',
      },
    });
  });

  it('provides save (favourite artist) for artist detail and library artists and respects feature gates', async () => {
    const onToggle = vi.fn().mockResolvedValue(undefined);
    const ctx = makeContext();

    // Artist detail (not yet favourited)
    const artistTarget = musicDetailActionTarget(
      { kind: 'artist', id: DISCOVERY_ARTIST.id, title: DISCOVERY_ARTIST.title, coverUrl: DISCOVERY_ARTIST.coverUrl },
      {
        isFavoriteArtist: false,
        onToggleFavoriteArtist: onToggle,
      },
    );
    const windowSave = musicAdapter.resolve(artistTarget, ctx).filter((a) => a.id === 'save');
    expect(windowSave.map((a) => a.id)).toEqual(['save']);
    expect(windowSave[0]?.active).toBe(false);
    await windowSave[0]?.onRun?.();
    expect(onToggle).toHaveBeenCalledTimes(1);

    // Library artist when already in favouriteArtistsStore
    favoriteArtistsStore.seed(1, [
      { name: 'Daft Punk', deezerId: '27', imageUrl: '', rating: 5 },
    ]);
    const libArtistTarget = musicLibraryArtistActionTarget(LIBRARY_ARTIST);
    const libActions = musicAdapter.resolve(libArtistTarget, ctx);
    const saveAction = libActions.find((a) => a.id === 'save');
    expect(saveAction?.active).toBe(true);
    expect(saveAction?.label).toBe('Favourited');

    // When music feature is disabled, favourite-artist save is hidden on library artist
    const noMusicCtx = makeContext({
      featureAvailable: (id) => id === FEATURE_IDS.musicLibrary || id === FEATURE_IDS.issues,
    });
    const libActionsNoMusic = musicAdapter.resolve(libArtistTarget, noMusicCtx);
    expect(libActionsNoMusic.map((a) => a.id)).toEqual(['report-issue']);
  });

  it('reports a TrackSeerr detail track against its album with the album cover', () => {
    const album = {
      ...ALBUM_DETAIL,
      coverUrl: '/api/requests/music/cover?path=%2Fcovers%2Fa.jpg',
    };
    const ctx = makeContext();
    const track = album.tracks[0]!;
    const actions = musicAdapter.resolve(musicDetailTrackActionTarget(track, album), ctx);
    actions.find((a) => a.id === 'report-issue')?.onRun?.();
    expect(ctx.openReportIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'trackseerr',
        target: expect.objectContaining({
          kind: 'track',
          id: 'trk-1',
          parent: { kind: 'album', id: 'alb-1' },
          posterUrl: album.coverUrl,
        }),
      }),
    );
  });

  it('provides request with tracks quota for playlist tracks', async () => {
    const onRequest = vi.fn();
    const ctx = makeContext();
    const target = playlistTrackActionTarget(
      {
        key: 'trk-key-1',
        track: {
          title: 'Digital Love',
          position: 1,
          artist: 'Daft Punk',
          album: 'Discovery',
          availability: 'missing',
          requestState: null,
          requestable: true,
        },
      },
      { onRequest },
    );
    const actions = musicAdapter.resolve(target, ctx);
    expect(actions.map((a) => a.id)).toEqual(['request']);
    expect(actions[0]?.quota).toEqual({ integration: 'trackseerr', kind: 'tracks' });
    await actions[0]?.onRun?.();
    expect(onRequest).toHaveBeenCalledTimes(1);
  });

  it('resolves taste-feedback and request on MusicDetailModal target', () => {
    const ctx = makeContext();
    const target = musicDetailActionTarget(ALBUM_DETAIL, {
      onRequestAlbum: vi.fn().mockResolvedValue(undefined),
      onViewRequest: vi.fn(),
    });
    const registry = createDefaultTitleActionRegistry();
    expect(registry.resolve(target, 'window', ctx).map((a) => a.id)).toEqual([
      'request',
      'open-artist',
      'view-request',
      'taste-feedback',
      'report-issue',
      'copy-link',
    ]);
  });
});

describe('Music modals, cards, and playlist rows with shared title actions', () => {
  it('MusicDetailModal static render uses two-row TitleToolRow with split request button and icon tools', () => {
    const html = renderWithProviders(
      <MusicDetailModal
        open
        detail={ALBUM_DETAIL}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-token"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onOpenArtist={vi.fn()}
        onRequestDiscoveryItem={vi.fn()}
        onRequestCustom={vi.fn().mockResolvedValue(true)}
        onViewRequest={vi.fn()}
      />,
    );

    expect(html).toContain('data-action-surface="window"');
    expect(html).toContain('data-tool-row="primary"');
    expect(html).toContain('data-tool-row="tools"');
    expect(html).toContain('Request album');
    expect(html).toContain('7/10 left');
    // View request sits in the Request split button's caret menu when album is also requestable
    expect(html).toContain('aria-label="More request options"');
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('lucide-triangle-alert');
    expect(html).toContain('aria-label="More like Daft Punk"');
    expect(html).toContain('aria-label="Request track One More Time"');
  });

  it('MusicLibraryAlbumModal and MusicLibraryArtistModal render TitleToolRow with no header actions', () => {
    const albumHtml = renderWithProviders(
      <MusicLibraryAlbumModal
        album={LIBRARY_ALBUM}
        tracks={[LIBRARY_TRACK]}
        loading={false}
        error={null}
        csrfToken="csrf-token"
        onOpenArtist={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(albumHtml).toContain('data-action-surface="window"');
    expect(albumHtml).toContain('View artist');
    expect(albumHtml).toContain('Report issue');

    const artistHtml = renderWithProviders(
      <MusicLibraryArtistModal
        artist={LIBRARY_ARTIST}
        albums={[LIBRARY_ALBUM]}
        loading={false}
        error={null}
        csrfToken="csrf-token"
        onOpenAlbum={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(artistHtml).toContain('data-action-surface="window"');
    expect(artistHtml).toContain('Favourite');
    expect(artistHtml).toContain('Report issue');
  });

  it('MusicCoverCard renders clean with no card tools or overflow menus', () => {
    const html = renderWithProviders(
      <MusicCoverCard
        item={DISCOVERY_ALBUM}
        onOpenDetail={vi.fn()}
        onRequest={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(html).not.toContain('data-art-zone="tools"');
    expect(html).not.toContain('data-art-zone="menu"');
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).toContain('View album details for Discovery');
  });

  it('PlaylistTrackList renders RowActions for requestable tracks', () => {
    const html = renderWithProviders(
      <PlaylistTrackList
        playlistId="pl-1"
        entries={[
          {
            key: 't1',
            track: {
              title: 'Digital Love',
              position: 1,
              artist: 'Daft Punk',
              album: 'Discovery',
              availability: 'missing',
              requestState: null,
              requestable: true,
            },
          },
          {
            key: 't2',
            track: {
              title: 'One More Time',
              position: 2,
              artist: 'Daft Punk',
              album: 'Discovery',
              availability: 'available',
              requestState: null,
              requestable: false,
            },
          },
        ]}
        totals={{ total: 2, missing: 1 }}
        selectedKeys={new Set()}
        requestingId={null}
        batchBusy={false}
        onToggle={vi.fn()}
        onToggleAll={vi.fn()}
        onRequestOne={vi.fn()}
        onRequestSelected={vi.fn()}
        onRequestMissing={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Request Digital Love"');
    expect(html).not.toContain('aria-label="Request One More Time"');
  });
});

describe('Navidrome detail and unified search providers', () => {
  it('search provider returns owned music library albums and artists with In library status', async () => {
    const registry = createDefaultSearchRegistry({
      fetchMusicLibraryAlbumsFn: vi.fn().mockResolvedValue({
        configured: true,
        items: [LIBRARY_ALBUM],
        hasMore: false,
      }),
      fetchMusicLibraryArtistsFn: vi.fn().mockResolvedValue({
        configured: true,
        items: [LIBRARY_ARTIST],
        hasMore: false,
      }),
    });

    const providers = registry.list(new Set([FEATURE_IDS.musicLibrary]));
    const libProvider = providers.find((p) => p.id === 'music-library');
    expect(libProvider).toBeDefined();

    const groups = await libProvider!.search('daft', new AbortController().signal);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.id).toBe('library-music');
    expect(groups[0]?.items).toHaveLength(2);

    const renderCtx: SearchRenderContext = {
      domainFilter: 'all',
      focusedKey: null,
      registerRowRef: vi.fn(),
      canRequest: true,
      onOpenSeerrDetail: vi.fn(),
      onOpenMusicDetail: vi.fn(),
      onOpenMusicLibraryAlbum: vi.fn(),
      onOpenMusicLibraryArtist: vi.fn(),
      onRequestMusicItem: vi.fn().mockResolvedValue(undefined),
      musicRequestingId: null,
      onOpenLibraryBook: vi.fn(),
      onOpenAudiobook: vi.fn(),
      onRequestBook: vi.fn().mockResolvedValue(undefined),
      requestingBookId: null,
      requestedBookIds: new Set(),
    };

    const html = renderWithProviders(<>{groups[0]!.render(renderCtx)}</>);
    expect(html).toContain('In your music library');
    expect(html).toContain('Homework');
    expect(html).toContain('Daft Punk');
    expect(html).toContain('In library');
  });

  it('detail provider opens a music library album and artist via DetailRegistry', () => {
    const registry = createDefaultDetailRegistry();
    const albumRef = musicLibraryAlbumRef(LIBRARY_ALBUM);
    const artistRef = musicLibraryArtistRef(LIBRARY_ARTIST);

    const albumProvider = registry.resolve(albumRef);
    expect(albumProvider?.id).toBe('music-library');

    const artistProvider = registry.resolve(artistRef);
    expect(artistProvider?.id).toBe('music-library');

    const detailCtx = {
      csrfToken: 'csrf-token',
      isAdmin: false,
      onClose: vi.fn(),
      openDetail: vi.fn(),
      onNavigate: vi.fn(),
    };

    const albumHtml = renderWithProviders(<>{albumProvider!.render(albumRef, detailCtx)}</>);
    expect(albumHtml).toContain('Homework');
    expect(albumHtml).toContain('View artist');
    expect(albumHtml).toContain('Report issue');

    const artistHtml = renderWithProviders(<>{artistProvider!.render(artistRef, detailCtx)}</>);
    expect(artistHtml).toContain('Daft Punk');
    expect(artistHtml).toContain('4 albums');
    expect(artistHtml).toContain('Favourite');
  });
});
