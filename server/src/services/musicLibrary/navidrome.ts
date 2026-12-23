import type { MusicLibraryAlbum, MusicLibraryArtist, MusicLibraryTrack } from '@homelobby/shared';
import type {
  NavidromeAlbum,
  NavidromeArtist,
  NavidromeClient,
  NavidromeTrack,
} from '../../providers/navidrome.js';
import type { MusicLibrarySource } from './types.js';

export const NAVIDROME_SOURCE_ID = 'navidrome';

const COVER_SIZE = 400;

function coverUrl(sourceId: string, coverArtId: string | null): string | null {
  return coverArtId ? `/api/music-library/${sourceId}/cover/${encodeURIComponent(coverArtId)}` : null;
}

export function toMusicLibraryAlbum(sourceId: string, album: NavidromeAlbum): MusicLibraryAlbum {
  return {
    sourceId,
    id: album.id,
    title: album.title,
    artist: album.artist,
    artistId: album.artistId,
    year: album.year,
    genres: album.genres,
    trackCount: album.trackCount,
    durationSeconds: album.durationSeconds,
    musicBrainzId: album.musicBrainzId,
    coverUrl: coverUrl(sourceId, album.coverArtId),
  };
}

export function toMusicLibraryArtist(sourceId: string, artist: NavidromeArtist): MusicLibraryArtist {
  return {
    sourceId,
    id: artist.id,
    name: artist.name,
    albumCount: artist.albumCount,
    musicBrainzId: artist.musicBrainzId,
    coverUrl: coverUrl(sourceId, artist.coverArtId),
  };
}

export function toMusicLibraryTrack(track: NavidromeTrack): MusicLibraryTrack {
  return {
    id: track.id,
    title: track.title,
    trackNumber: track.trackNumber,
    discNumber: track.discNumber,
    durationSeconds: track.durationSeconds,
    artist: track.artist,
  };
}

/** Navidrome as the first music library source; every call goes through the existing client. */
export function createNavidromeMusicSource(client: NavidromeClient): MusicLibrarySource {
  const sourceId = NAVIDROME_SOURCE_ID;
  return {
    sourceId,
    isAvailable: () => client.isConfigured,
    async listAlbums({ q, sort, page, limit }) {
      const offset = page * limit;
      const result = q
        ? await client.searchAlbums({ query: q, offset, size: limit })
        : await client.listAlbums({
            type: sort === 'recent' ? 'newest' : 'alphabeticalByName',
            offset,
            size: limit,
          });
      return { items: result.items.map((a) => toMusicLibraryAlbum(sourceId, a)), hasMore: result.hasMore };
    },
    async listArtists({ q, page, limit }) {
      const offset = page * limit;
      if (q) {
        const result = await client.searchArtists({ query: q, offset, size: limit });
        return { items: result.items.map((a) => toMusicLibraryArtist(sourceId, a)), hasMore: result.hasMore };
      }
      // The A to Z call is not paged upstream: slice it here.
      const all = await client.listArtists();
      const items = all.slice(offset, offset + limit).map((a) => toMusicLibraryArtist(sourceId, a));
      return { items, hasMore: offset + limit < all.length };
    },
    async getAlbum(albumId) {
      const detail = await client.getAlbum(albumId);
      if (!detail) return null;
      return {
        album: toMusicLibraryAlbum(sourceId, detail.album),
        tracks: detail.tracks.map(toMusicLibraryTrack),
      };
    },
    async getArtist(artistId) {
      const detail = await client.getArtist(artistId);
      if (!detail) return null;
      return {
        artist: toMusicLibraryArtist(sourceId, detail.artist),
        albums: detail.albums.map((a) => toMusicLibraryAlbum(sourceId, a)),
      };
    },
    fetchCover: (coverId) => client.fetchCover(coverId, COVER_SIZE),
  };
}
