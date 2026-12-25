import { formatDurationMs } from '../../../lib';

/** Formats a track length as `M:SS`. */
export function formatTrackLength(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0:00';
  }
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function describePlexPlaylistMeta(trackCount: number, durationMs: number): string {
  return `${trackCount} ${trackCount === 1 ? 'track' : 'tracks'} · ${formatDurationMs(durationMs)}`;
}

/** Back-compat name for the millisecond duration formatter. */
export { formatDurationMs as formatDuration };
