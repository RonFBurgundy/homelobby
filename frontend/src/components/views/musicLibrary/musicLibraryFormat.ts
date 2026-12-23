import type { MusicLibraryAlbum, MusicLibraryTrack } from '@homelobby/shared';

/** `3:45` or `1:02:07`; null when the length is unknown. */
export function formatTrackDuration(seconds: number | null): string | null {
  if (seconds === null || seconds <= 0) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

/** Short facts for an album: year, track count, total length. */
export function albumFacts(album: Pick<MusicLibraryAlbum, 'year' | 'trackCount' | 'durationSeconds'>): string[] {
  const facts: string[] = [];
  if (album.year !== null) facts.push(String(album.year));
  facts.push(`${album.trackCount} ${album.trackCount === 1 ? 'track' : 'tracks'}`);
  const length = formatTrackDuration(album.durationSeconds);
  if (length) facts.push(length);
  return facts;
}

/** `1-04` when the album spans several discs, `4` otherwise; null when the track has no number. */
export function trackNumberLabel(track: MusicLibraryTrack, multiDisc: boolean): string | null {
  if (track.trackNumber === null || track.trackNumber <= 0) return null;
  const number = String(track.trackNumber).padStart(2, '0');
  return multiDisc && track.discNumber !== null ? `${track.discNumber}-${number}` : number;
}
