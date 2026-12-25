import type {
  MusicArtistProfile,
  MusicProfileAlbum,
  MusicProfileLibraryOnly,
  MusicProfileTrack,
} from '@homelobby/shared';
import {
  normalizeOptionalString,
  normalizeTrackseerrCoverUrl,
  optionalCount,
} from './common.js';

function profileString(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return normalizeOptionalString(raw);
}

function profileRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function normalizeProfileAlbum(raw: unknown): MusicProfileAlbum | null {
  const row = profileRecord(raw);
  const id = profileString(row['id']);
  const title = normalizeOptionalString(row['title']);
  if (id === null || title === null) return null;
  return {
    id,
    title,
    artist: normalizeOptionalString(row['artist']) ?? '',
    coverUrl: normalizeTrackseerrCoverUrl(row['cover_url']),
    releaseDate: normalizeOptionalString(row['release_date']),
    recordType: normalizeOptionalString(row['record_type']),
    status: normalizeOptionalString(row['status']) ?? 'none',
    requestId: profileString(row['request_id']),
    requestStatus: normalizeOptionalString(row['request_status']),
    haveTracks: optionalCount(row['have_tracks']),
    totalTracks: optionalCount(row['total_tracks']),
    artistDiscoveryId: profileString(row['artist_discovery_id']),
  };
}

function normalizeProfileAlbums(raw: unknown): MusicProfileAlbum[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const albums: MusicProfileAlbum[] = [];
  for (const entry of raw) {
    const album = normalizeProfileAlbum(entry);
    if (album && !seen.has(album.id)) {
      seen.add(album.id);
      albums.push(album);
    }
  }
  return albums;
}

function normalizeProfileTrack(raw: unknown): MusicProfileTrack | null {
  const row = profileRecord(raw);
  const id = profileString(row['id']);
  if (id === null) return null;
  const duration = row['duration'];
  return {
    id,
    title: normalizeOptionalString(row['title']) ?? '',
    album: normalizeOptionalString(row['album']),
    durationSeconds:
      typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        ? Math.round(duration)
        : null,
    status: normalizeOptionalString(row['status']) ?? 'none',
    requestId: profileString(row['request_id']),
    requestStatus: normalizeOptionalString(row['request_status']),
  };
}

/** Attribution for artist photos hosted on Wikimedia, judged from the raw upstream URL (before any rewrite). */
export function artistImageCredit(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    return host === 'commons.wikimedia.org' || host === 'upload.wikimedia.org'
      ? 'Photo: Wikimedia Commons'
      : null;
  } catch {
    return null;
  }
}

/**
 * Whitelist-maps TrackSeerr's artist profile into the requester-safe DTO. Admin-only fields (`library`,
 * `quality`, library ids, link confidence) and track `preview_url` are never copied, whatever the upstream sends.
 * Returns null when the payload has no usable artist name.
 */
export function normalizeArtistProfile(raw: unknown): MusicArtistProfile | null {
  const root = profileRecord(raw);
  const artist = profileRecord(root['artist']);
  const name = normalizeOptionalString(artist['name']);
  if (name === null) return null;

  const topTracks: MusicProfileTrack[] = [];
  if (Array.isArray(root['top_tracks'])) {
    for (const entry of root['top_tracks']) {
      const track = normalizeProfileTrack(entry);
      if (track) topTracks.push(track);
    }
  }

  const discography = profileRecord(root['discography']);
  const libraryOnly: MusicProfileLibraryOnly[] = [];
  if (Array.isArray(discography['library_only'])) {
    for (const entry of discography['library_only']) {
      const row = profileRecord(entry);
      const title = normalizeOptionalString(row['title']);
      if (title === null) continue;
      const year = row['year'];
      libraryOnly.push({
        title,
        year: typeof year === 'number' && Number.isInteger(year) ? year : null,
        status: normalizeOptionalString(row['status']) ?? 'none',
        haveTracks: optionalCount(row['have_tracks']),
        totalTracks: optionalCount(row['total_tracks']),
      });
    }
  }

  return {
    artist: {
      name,
      imageUrl: normalizeTrackseerrCoverUrl(artist['image_url']),
      imageCredit: artistImageCredit(artist['image_url']),
      discoveryId: profileString(artist['discovery_id']),
    },
    topTracks,
    discography: {
      albums: normalizeProfileAlbums(discography['albums']),
      singlesEps: normalizeProfileAlbums(discography['singles_eps']),
      compilations: normalizeProfileAlbums(discography['compilations']),
      libraryOnly,
    },
  };
}
