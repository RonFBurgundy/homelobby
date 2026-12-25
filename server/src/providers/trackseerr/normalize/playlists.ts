import type {
  MusicPlaylist,
  MusicPlaylistTrack,
  MusicPlaylistTrackAvailability,
  MusicPlaylistTrackRequestState,
} from '@homelobby/shared';
import {
  normalizeOptionalString,
  normalizeTrackseerrCoverUrl,
  optionalCount,
} from './common.js';

export interface RawTrackseerrServerState {
  readonly server_id?: string | number | null;
  readonly status?: string | null;
  readonly matched?: number | null;
  readonly missing?: number | null;
  readonly error?: string | null;
  readonly synced_at?: string | null;
}

export interface RawTrackseerrPlaylist {
  readonly id?: string | number;
  readonly name?: string;
  readonly service?: string | null;
  readonly description?: string | null;
  readonly poster_url?: string | null;
  readonly enabled?: boolean;
  readonly track_count?: number | null;
  readonly tracks_json?: string | null;
  readonly server_states?: RawTrackseerrServerState[] | null;
}

export interface RawTrackseerrPlaylistTrack {
  readonly title?: string;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly position?: number | null;
  readonly status?: string | null;
  readonly monitor_state?: string | null;
}

export interface RawTrackseerrPlaylistTracksEnvelope {
  readonly tracks?: RawTrackseerrPlaylistTrack[];
  readonly total?: number | null;
  readonly missing?: number | null;
  readonly synced?: boolean | null;
}

export interface TracksJsonLogger {
  readonly warn?: (fields: Record<string, unknown>, msg: string) => void;
}

function mapPlaylistTrackAvailability(status: unknown): MusicPlaylistTrackAvailability {
  switch (status) {
    case 'matched':
      return 'available';
    case 'missing':
      return 'missing';
    case 'ignored':
      return 'ignored';
    default:
      return 'pending';
  }
}

function mapPlaylistTrackRequestState(
  availability: MusicPlaylistTrackAvailability,
  monitorState: unknown,
): MusicPlaylistTrackRequestState | null {
  if (availability !== 'missing') {
    return null;
  }
  switch (monitorState) {
    case 'monitored':
    case 'requested':
      return 'requested';
    case 'grabbed':
      return 'downloading';
    case 'not_monitored':
      return 'not_requested';
    default:
      return null;
  }
}

export function toPlaylistTrack(
  raw: RawTrackseerrPlaylistTrack,
  title: string,
): MusicPlaylistTrack {
  const availability = mapPlaylistTrackAvailability(raw.status);
  const requestState = mapPlaylistTrackRequestState(availability, raw.monitor_state);
  return {
    title,
    artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
    album: normalizeOptionalString(raw.album),
    position:
      typeof raw.position === 'number' && Number.isInteger(raw.position) ? raw.position : null,
    availability,
    requestState,
    requestable:
      availability === 'missing' &&
      requestState !== 'requested' &&
      requestState !== 'downloading',
  };
}

export function parseTracksJson(
  raw: unknown,
  logger?: TracksJsonLogger,
): MusicPlaylistTrack[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const tracks: MusicPlaylistTrack[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const rec = entry as RawTrackseerrPlaylistTrack;
      const title = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (title.length === 0) {
        continue;
      }
      // The stored snapshot carries no per-track state: unknown must never offer a request.
      tracks.push({
        title,
        artist: typeof rec.artist === 'string' ? rec.artist.trim() : '',
        album: normalizeOptionalString(rec.album),
        position: null,
        availability: 'pending',
        requestState: null,
        requestable: false,
      });
    }
    return tracks;
  } catch (err) {
    // Log only the failure reason, never the snapshot contents.
    logger?.warn?.(
      { err: err instanceof Error ? err.message : 'Unknown error', length: raw.length },
      'TrackSeerr playlist tracks_json snapshot is not valid JSON',
    );
    return [];
  }
}

/** Aggregate counts are only unambiguous when TrackSeerr reports exactly one server state. */
function singleServerCounts(raw: RawTrackseerrPlaylist): {
  availableCount: number | null;
  missingCount: number | null;
} {
  const states = Array.isArray(raw.server_states) ? raw.server_states : [];
  const only = states.length === 1 ? states[0] : undefined;
  if (!only) {
    return { availableCount: null, missingCount: null };
  }
  return { availableCount: optionalCount(only.matched), missingCount: optionalCount(only.missing) };
}

export function normalizePlaylist(
  raw: RawTrackseerrPlaylist,
  logger?: TracksJsonLogger,
): MusicPlaylist | null {
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (id.length === 0 || name.length === 0) {
    return null;
  }

  const trackCount =
    typeof raw.track_count === 'number' &&
    Number.isInteger(raw.track_count) &&
    raw.track_count >= 0
      ? raw.track_count
      : parseTracksJson(raw.tracks_json, logger).length;

  return {
    id,
    name,
    service: typeof raw.service === 'string' ? raw.service.trim() : '',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    posterUrl: normalizeTrackseerrCoverUrl(raw.poster_url),
    enabled: raw.enabled !== false,
    trackCount,
    ...singleServerCounts(raw),
  };
}
