import type {
  MusicDetailTrack,
  MusicDiscoveryItem,
  MusicForMeSetup,
} from '@homelobby/shared';
import {
  asRec,
  normalizeItemType,
  normalizeOptionalString,
  normalizeTrackseerrCoverUrl,
} from './common.js';

export interface RawTrackseerrItem {
  readonly id?: string | number;
  readonly item_type?: string;
  readonly title?: string;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly cover_url?: string | null;
  readonly release_date?: string | null;
  readonly status?: string | null;
  readonly request_status?: string | null;
  readonly artist_discovery_id?: string | null;
  readonly album_discovery_id?: string | null;
  readonly genres?: unknown;
}

export interface RawTrackseerrListResponse {
  readonly items?: RawTrackseerrItem[];
}

export interface RawTrackseerrRow {
  readonly key?: string;
  readonly title?: string;
  readonly kind?: string;
  readonly items?: RawTrackseerrItem[];
}

export interface RawTrackseerrForMeResponse {
  readonly rows?: RawTrackseerrRow[];
  readonly setup?: unknown;
}

export interface RawTrackseerrDetailTrack {
  readonly id?: string | number;
  readonly title?: string;
  readonly track_number?: number | null;
  readonly duration?: number | null;
  readonly duration_seconds?: number | null;
  readonly status?: string | null;
}

export interface RawTrackseerrDetailResponse {
  readonly id?: string | number;
  readonly title?: string;
  readonly name?: string;
  readonly artist?: string | null;
  readonly artist_id?: string | null;
  readonly artist_discovery_id?: string | null;
  readonly cover_url?: string | null;
  readonly release_date?: string | null;
  readonly status?: string | null;
  readonly tracks?: RawTrackseerrDetailTrack[];
  readonly top_tracks?: RawTrackseerrDetailTrack[];
  readonly albums?: RawTrackseerrItem[];
  readonly singles_eps?: RawTrackseerrItem[];
  readonly compilations?: RawTrackseerrItem[];
}

/** Genre names of an artist card: strings only, trimmed, non-empty, at most 10; undefined when none remain. */
export function normalizeGenres(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const genres: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim().slice(0, 100);
    if (trimmed.length > 0) genres.push(trimmed);
    if (genres.length >= 10) break;
  }
  return genres.length > 0 ? genres : undefined;
}

export function normalizeDiscoveryItem(raw: RawTrackseerrItem): MusicDiscoveryItem | null {
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (id.length === 0 || title.length === 0) {
    return null;
  }

  const genres = normalizeGenres(raw.genres);
  return {
    id,
    itemType: normalizeItemType(raw.item_type),
    title,
    artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
    album: normalizeOptionalString(raw.album),
    coverUrl: normalizeTrackseerrCoverUrl(raw.cover_url),
    releaseDate: normalizeOptionalString(raw.release_date),
    status: typeof raw.status === 'string' ? raw.status : null,
    requestStatus: typeof raw.request_status === 'string' ? raw.request_status : null,
    artistDiscoveryId: normalizeOptionalString(raw.artist_discovery_id),
    albumDiscoveryId: normalizeOptionalString(raw.album_discovery_id),
    ...(genres ? { genres } : {}),
  };
}

export function normalizeDetailTrack(raw: RawTrackseerrDetailTrack): MusicDetailTrack | null {
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (id.length === 0 || title.length === 0) {
    return null;
  }

  const trackNumber =
    typeof raw.track_number === 'number' &&
    Number.isInteger(raw.track_number) &&
    raw.track_number >= 0
      ? raw.track_number
      : null;

  const rawDuration = raw.duration_seconds ?? raw.duration;
  const durationSeconds =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration >= 0
      ? Math.round(rawDuration)
      : null;

  return {
    id,
    title,
    trackNumber,
    durationSeconds,
    status: typeof raw.status === 'string' ? raw.status : null,
  };
}

export function normalizeForMeSetup(raw: unknown): MusicForMeSetup | null {
  const s = asRec(raw);
  if (!s) {
    return null;
  }
  return {
    hasPicks: s['has_picks'] === true,
    hasListens: s['has_listens'] === true,
    listenbrainzConnected: s['listenbrainz_connected'] === true,
  };
}
