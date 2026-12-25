import type { MusicLibraryAlbum, MusicLibraryTrack } from '@homelobby/shared';
import { formatTrackDuration } from '../../../lib';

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

export { formatTrackDuration };
