import type { CreateMusicRequest, MusicPlaylist, MusicPlaylistTrack } from '@homelobby/shared';
import { toMusicRequestPayload } from '../../../services/requestPayloads';
import type { StatusTone } from '../../ui/statusTones';

/** Maximum number of tracks TrackSeerr accepts in one batch. */
export const MAX_BATCH_TRACKS = 50;

export interface PlaylistTrackEntry {
  readonly key: string;
  readonly track: MusicPlaylistTrack;
}

export function toggleSelection(
  selection: ReadonlySet<string>,
  key: string,
): ReadonlySet<string> {
  const next = new Set(selection);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

export interface TrackChip {
  readonly tone: StatusTone;
  readonly label: string;
}

/** Chip for a track's availability; `requestState` only matters for tracks still missing. */
export function trackChip(track: MusicPlaylistTrack): TrackChip {
  switch (track.availability) {
    case 'available':
      return { tone: 'success', label: 'In library' };
    case 'pending':
      return { tone: 'neutral', label: 'Checking' };
    case 'ignored':
      return { tone: 'neutral', label: 'Ignored' };
    case 'missing':
      if (track.requestState === 'downloading') {
        return { tone: 'info', label: 'Downloading' };
      }
      if (track.requestState === 'requested') {
        return { tone: 'attention', label: 'Requested' };
      }
      return { tone: 'off', label: 'Missing' };
  }
}

/** Optimistic local state after a successful request: still missing, now requested. */
export function markRequested(track: MusicPlaylistTrack): MusicPlaylistTrack {
  return { ...track, availability: 'missing', requestState: 'requested', requestable: false };
}

export interface TrackTotalsInput {
  readonly total: number | null;
  readonly missing: number | null;
}

export interface PlaylistTrackSummary {
  readonly total: number;
  readonly missing: number;
  readonly inLibrary: number;
}

/** Header counts: prefer the server totals, fall back to counting the rows we have. */
export function summarizeTracks(
  tracks: readonly MusicPlaylistTrack[],
  totals: TrackTotalsInput | null,
): PlaylistTrackSummary {
  const total = totals?.total ?? tracks.length;
  const missing =
    totals?.missing ?? tracks.filter((track) => track.availability === 'missing').length;
  return { total, missing, inLibrary: Math.max(0, total - missing) };
}

/** Playlist card line, or `null` while the aggregate counts are unknown. */
export function describePlaylistCounts(playlist: MusicPlaylist): string | null {
  if (playlist.missingCount === null) {
    return null;
  }
  const tracks = `${playlist.trackCount} ${playlist.trackCount === 1 ? 'track' : 'tracks'}`;
  return playlist.missingCount === 0 ? `${tracks} · All in library` : `${tracks} · ${playlist.missingCount} missing`;
}

export function selectAllRequestable(
  tracks: readonly PlaylistTrackEntry[],
  isRequestable: (entry: PlaylistTrackEntry) => boolean,
): ReadonlySet<string> {
  const next = new Set<string>();
  for (const entry of tracks) {
    if (isRequestable(entry)) {
      next.add(entry.key);
    }
  }
  return next;
}

/** Same field mapping as the single per-track request. */
export function toTrackRequest(track: MusicPlaylistTrack): CreateMusicRequest {
  // Batch requests skip `postMusicRequest`, so clamp here.
  return toMusicRequestPayload({
    itemType: 'track',
    title: track.title,
    artist: track.artist || 'Unknown artist',
    album: track.album,
    coverUrl: null,
    releaseDate: null,
    foreignId: null,
  });
}

export function buildBatchItems(tracks: readonly MusicPlaylistTrack[]): CreateMusicRequest[] {
  return tracks.map(toTrackRequest);
}
