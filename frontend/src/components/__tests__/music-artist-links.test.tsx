import { isValidElement, type MouseEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MusicDiscoveryItem } from '@homelobby/shared';
import type { MusicArtistProfile } from '@homelobby/shared';
import type { UseMusicArtistProfileReturn } from '../music/artistProfile';
import { MusicCoverCard, resolveMusicDetailTarget } from '../media';
import { MusicDetailModal, type MusicDetailData } from '../views/requests/MusicDetailModal';
import { buildMusicRows } from '../../discover/providers/music';

const profileMock = vi.hoisted(() => ({
  state: { profile: null, loading: false, failed: true, refetch: async () => undefined } as UseMusicArtistProfileReturn,
}));

vi.mock('../music/artistProfile/useMusicArtistProfile', () => ({
  useMusicArtistProfile: () => profileMock.state,
}));

function makeAlbumItem(overrides: Partial<MusicDiscoveryItem> = {}): MusicDiscoveryItem {
  return {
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
    ...overrides,
  };
}

function makeAlbumDetail(overrides: Partial<MusicDetailData> = {}): MusicDetailData {
  return {
    kind: 'album',
    id: 'alb-1',
    title: 'Discovery',
    artist: 'Daft Punk',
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
    ],
    albums: [],
    artistDiscoveryId: 'art-1',
    ...overrides,
  };
}

function makeArtistDetail(overrides: Partial<MusicDetailData> = {}): MusicDetailData {
  return {
    kind: 'artist',
    id: 'art-1',
    title: 'Daft Punk',
    artist: null,
    coverUrl: null,
    releaseDate: null,
    status: null,
    tracks: [],
    albums: [
      makeAlbumItem({ id: 'alb-1', albumDiscoveryId: 'alb-1', title: 'Discovery' }),
      makeAlbumItem({
        id: 'alb-2',
        albumDiscoveryId: 'alb-disc-2',
        title: 'Homework',
        releaseDate: '1997-01-20',
      }),
    ],
    ...overrides,
  };
}

interface ButtonProps {
  readonly onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly 'aria-label'?: string;
}

describe('music artist-album text-link navigation', () => {
  describe('MusicDetailModal', () => {
    it('renders an artist text link with aria-label="View artist" in album view when artistDiscoveryId is set', () => {
      const html = renderToStaticMarkup(
        <MusicDetailModal
          open
          detail={makeAlbumDetail({ artistDiscoveryId: 'art-1' })}
          loading={false}
          error={null}
          requestingId={null}
          onClose={vi.fn()}
          onOpenAlbum={vi.fn()}
          onOpenArtist={vi.fn()}
          onRequestDiscoveryItem={vi.fn()}
          onRequestCustom={vi.fn()}
        />,
      );

      expect(html).toContain('aria-label="View artist"');
      expect(html).toMatch(/<button[^>]*aria-label="View artist"[^>]*>Daft Punk<\/button>/);
    });

    it('renders plain artist text in album view when artistDiscoveryId is absent', () => {
      const html = renderToStaticMarkup(
        <MusicDetailModal
          open
          detail={makeAlbumDetail({ artistDiscoveryId: null })}
          loading={false}
          error={null}
          requestingId={null}
          onClose={vi.fn()}
          onOpenAlbum={vi.fn()}
          onOpenArtist={vi.fn()}
          onRequestDiscoveryItem={vi.fn()}
          onRequestCustom={vi.fn()}
        />,
      );

      expect(html).toContain('Daft Punk');
      expect(html).not.toContain('aria-label="View artist"');
    });

    it('renders a clickable album title link per discography album in artist view (profile unavailable fallback)', () => {
      const onOpenAlbum = vi.fn();
      const html = renderToStaticMarkup(
        <MusicDetailModal
          open
          detail={makeArtistDetail()}
          loading={false}
          error={null}
          requestingId={null}
          onClose={vi.fn()}
          onOpenAlbum={onOpenAlbum}
          onOpenArtist={vi.fn()}
          onRequestDiscoveryItem={vi.fn()}
          onRequestCustom={vi.fn()}
        />,
      );

      expect(html).toMatch(/<button[^>]*aria-label="View album Discovery"[^>]*>Discovery<\/button>/);
      expect(html).toMatch(/<button[^>]*aria-label="View album Homework"[^>]*>Homework<\/button>/);
      expect(html).not.toContain('aria-label="View artist"');
    });
  });

  describe('MusicDetailModal artist profile', () => {
    const profile: MusicArtistProfile = {
      artist: { name: 'Daft Punk', imageUrl: null, imageCredit: null, discoveryId: 'art-1' },
      topTracks: [
        { id: 't1', title: 'One More Time', album: 'Discovery', durationSeconds: 320, status: 'none', requestId: null, requestStatus: null },
      ],
      discography: {
        albums: [
          { id: 'alb-1', title: 'Discovery', artist: 'Daft Punk', coverUrl: null, releaseDate: '2001-03-12', recordType: 'album', status: 'in_library', requestId: null, requestStatus: null, haveTracks: null, totalTracks: null, artistDiscoveryId: 'art-1' },
        ],
        singlesEps: [],
        compilations: [],
        libraryOnly: [],
      },
    };

    it('shows a visible Wikimedia credit caption under the artist photo', () => {
      profileMock.state = {
        profile: { ...profile, artist: { ...profile.artist, imageUrl: 'https://upload.wikimedia.org/x.jpg', imageCredit: 'Photo: Wikimedia Commons' } },
        loading: false,
        failed: false,
        refetch: async () => undefined,
      };
      try {
        const html = renderToStaticMarkup(
          <MusicDetailModal open detail={makeArtistDetail()} loading={false} error={null} requestingId={null} onClose={vi.fn()} onOpenAlbum={vi.fn()} onOpenArtist={vi.fn()} onRequestDiscoveryItem={vi.fn()} onRequestCustom={vi.fn()} />,
        );
        expect(html).toContain('>Photo: Wikimedia Commons</span>');
      } finally {
        profileMock.state = { profile: null, loading: false, failed: true, refetch: async () => undefined };
      }
    });

    it('renders top tracks and the grouped discography instead of the plain album grid', () => {
      profileMock.state = { profile, loading: false, failed: false, refetch: async () => undefined };
      try {
        const html = renderToStaticMarkup(
          <MusicDetailModal
            open
            detail={makeArtistDetail()}
            loading={false}
            error={null}
            requestingId={null}
            onClose={vi.fn()}
            onOpenAlbum={vi.fn()}
            onOpenArtist={vi.fn()}
            onRequestDiscoveryItem={vi.fn()}
            onRequestCustom={vi.fn()}
          />,
        );
        expect(html).toContain('aria-label="Top tracks"');
        expect(html).toContain('One More Time');
        expect(html).toContain('aria-label="Request track One More Time"');
        expect(html).toContain('aria-label="Albums"');
        expect(html).toContain('aria-label="View album Discovery"');
        expect(html).toContain('In library');
        expect(html).not.toContain('aria-label="Artist discography"');
      } finally {
        profileMock.state = { profile: null, loading: false, failed: true, refetch: async () => undefined };
      }
    });
  });

  describe('MusicCoverCard', () => {
    it('renders an artist text link on album cards when artistDiscoveryId is present', () => {
      const onOpenDetail = vi.fn();
      const onOpenArtist = vi.fn();
      const item = makeAlbumItem({ artistDiscoveryId: 'art-1' });

      const html = renderToStaticMarkup(
        <MusicCoverCard item={item} onOpenDetail={onOpenDetail} onOpenArtist={onOpenArtist} />,
      );

      expect(html).toContain('aria-label="View artist Daft Punk"');
      expect(html).toContain('aria-label="View album details for Discovery"');

      // Exercise the artist button click directly to confirm stopPropagation and callback isolation.
      const cardElement = MusicCoverCard({
        item,
        onOpenDetail,
        onOpenArtist,
      });
      const renderArtCard = (
        cardElement.props as {
          readonly children?: (slots: { readonly tools: null; readonly menu: null }) => JSX.Element;
        }
      ).children;
      const artCard = renderArtCard ? renderArtCard({ tools: null, menu: null }) : cardElement;
      const subtitle = (artCard.props as { readonly subtitle?: unknown }).subtitle;
      expect(isValidElement<ButtonProps>(subtitle)).toBe(true);
      if (isValidElement<ButtonProps>(subtitle)) {
        const stopPropagation = vi.fn();
        subtitle.props.onClick?.({
          stopPropagation,
        } as unknown as MouseEvent<HTMLButtonElement>);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
        expect(onOpenArtist).toHaveBeenCalledWith('art-1');
        expect(onOpenDetail).not.toHaveBeenCalled();
      }
    });

    it('renders an artist text link on track cards when artistDiscoveryId is present', () => {
      const item = makeAlbumItem({
        id: 'trk-1',
        itemType: 'track',
        title: 'Digital Love',
        albumDiscoveryId: 'alb-1',
        artistDiscoveryId: 'art-1',
      });

      const html = renderToStaticMarkup(
        <MusicCoverCard item={item} onOpenDetail={vi.fn()} onOpenArtist={vi.fn()} />,
      );

      expect(html).toContain('aria-label="View artist Daft Punk"');
    });

    it('renders plain artist text when artistDiscoveryId is absent', () => {
      const item = makeAlbumItem({ artistDiscoveryId: null });

      const html = renderToStaticMarkup(
        <MusicCoverCard item={item} onOpenDetail={vi.fn()} onOpenArtist={vi.fn()} />,
      );

      expect(html).toContain('Daft Punk');
      expect(html).not.toContain('aria-label="View artist Daft Punk"');
    });

    it('does not render a separate artist link on artist cards', () => {
      const item = makeAlbumItem({
        id: 'art-1',
        itemType: 'artist',
        title: 'Daft Punk',
        artist: 'Daft Punk',
        album: null,
        albumDiscoveryId: null,
        artistDiscoveryId: 'art-1',
      });

      const html = renderToStaticMarkup(
        <MusicCoverCard item={item} onOpenDetail={vi.fn()} onOpenArtist={vi.fn()} />,
      );

      expect(html).toContain('aria-label="View artist details for Daft Punk"');
      expect(html).not.toContain('aria-label="View artist Daft Punk"');
    });
  });

  describe('resolveMusicDetailTarget', () => {
    it('maps artist items to artist target using artistDiscoveryId with fallback to id', () => {
      expect(
        resolveMusicDetailTarget(
          makeAlbumItem({ itemType: 'artist', id: 'raw-1', artistDiscoveryId: 'art-99' }),
        ),
      ).toEqual({ kind: 'artist', id: 'art-99' });

      expect(
        resolveMusicDetailTarget(
          makeAlbumItem({ itemType: 'artist', id: 'raw-1', artistDiscoveryId: null }),
        ),
      ).toEqual({ kind: 'artist', id: 'raw-1' });
    });

    it('maps album items to album target using albumDiscoveryId with fallback to id', () => {
      expect(
        resolveMusicDetailTarget(
          makeAlbumItem({ itemType: 'album', id: 'raw-alb', albumDiscoveryId: 'alb-42' }),
        ),
      ).toEqual({ kind: 'album', id: 'alb-42' });

      expect(
        resolveMusicDetailTarget(
          makeAlbumItem({ itemType: 'album', id: 'raw-alb', albumDiscoveryId: null }),
        ),
      ).toEqual({ kind: 'album', id: 'raw-alb' });
    });

    it('maps track items to album when albumDiscoveryId is set, else artist, else id', () => {
      expect(
        resolveMusicDetailTarget(
          makeAlbumItem({
            itemType: 'track',
            id: 'trk-1',
            albumDiscoveryId: 'alb-1',
            artistDiscoveryId: 'art-1',
          }),
        ),
      ).toEqual({ kind: 'album', id: 'alb-1' });

      expect(
        resolveMusicDetailTarget(
          makeAlbumItem({
            itemType: 'track',
            id: 'trk-1',
            albumDiscoveryId: null,
            artistDiscoveryId: 'art-1',
          }),
        ),
      ).toEqual({ kind: 'artist', id: 'art-1' });

      expect(
        resolveMusicDetailTarget(
          makeAlbumItem({
            itemType: 'track',
            id: 'trk-1',
            albumDiscoveryId: null,
            artistDiscoveryId: null,
          }),
        ),
      ).toEqual({ kind: 'album', id: 'trk-1' });
    });
  });

  describe('discover provider wiring', () => {
    it('renders artist links inside discover music rows', () => {
      const openMusicDetail = vi.fn();
      const rows = buildMusicRows(
        [
          {
            key: 'for-you',
            title: 'For You',
            kind: 'albums',
            items: [makeAlbumItem({ artistDiscoveryId: 'art-1' })],
          },
        ],
        {
          openMusicDetail,
          setFilter: vi.fn(),
          loadMoreMusicRow: vi.fn(),
        },
      );

      expect(rows).toHaveLength(1);
      const html = renderToStaticMarkup(rows[0]!.render(true, vi.fn()));
      expect(html).toContain('aria-label="View artist Daft Punk"');
    });
  });
});
