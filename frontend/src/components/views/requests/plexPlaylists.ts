/** Formats a millisecond duration as `H h M m` (or `M m` under an hour, `M:SS` for single tracks). */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0 m';
  }
  const totalMinutes = Math.round(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours} h ${minutes} m` : `${minutes} m`;
}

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
  return `${trackCount} ${trackCount === 1 ? 'track' : 'tracks'} · ${formatDuration(durationMs)}`;
}
