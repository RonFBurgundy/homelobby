import type {
  MediaAvailabilityStatus,
  MediaRequestType,
  SeerrIssueType,
  SeerrMediaItem,
  SeerrRequestStatus,
} from '@homelobby/shared';
import type { RawSeerrResult } from '../types.js';

export const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w342';
export const TMDB_NETWORK_LOGO_BASE =
  'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)';
export const TMDB_STUDIO_LOGO_BASE = TMDB_NETWORK_LOGO_BASE;
export const TMDB_BACKDROP_BASE = 'https://image.tmdb.org/t/p/w780';
export const TMDB_PROFILE_BASE = 'https://image.tmdb.org/t/p/w185';
export const YOUTUBE_KEY_REGEX = /^[a-zA-Z0-9_-]{6,20}$/;

export const DISCOVER_STUDIOS: ReadonlyArray<{ readonly id: number; readonly title: string }> = [
  { id: 420, title: 'Marvel Studios' },
  { id: 3, title: 'Pixar' },
  { id: 41077, title: 'A24' },
  { id: 2, title: 'Walt Disney Pictures' },
  { id: 6125, title: 'Walt Disney Animation Studios' },
  { id: 1, title: 'Lucasfilm Ltd.' },
  { id: 174, title: 'Warner Bros. Pictures' },
  { id: 12, title: 'New Line Cinema' },
  { id: 33, title: 'Universal Pictures' },
  { id: 6704, title: 'Illumination' },
  { id: 4, title: 'Paramount Pictures' },
  { id: 5, title: 'Columbia Pictures' },
  { id: 25, title: '20th Century Studios' },
  { id: 21, title: 'Metro-Goldwyn-Mayer' },
  { id: 1632, title: 'Lionsgate' },
  { id: 521, title: 'DreamWorks Animation' },
  { id: 923, title: 'Legendary Pictures' },
  { id: 3172, title: 'Blumhouse Productions' },
  { id: 10342, title: 'Studio Ghibli' },
  { id: 10146, title: 'Focus Features' },
  { id: 90733, title: 'Neon' },
];

export function isDiscoverStudioId(id: number): boolean {
  return DISCOVER_STUDIOS.some((s) => s.id === id);
}

export const DISCOVER_NETWORKS: ReadonlyArray<{ readonly id: number; readonly title: string }> = [
  { id: 213, title: 'Netflix' },
  { id: 2739, title: 'Disney+' },
  { id: 1024, title: 'Prime Video' },
  { id: 2552, title: 'Apple TV+' },
  { id: 453, title: 'Hulu' },
  { id: 49, title: 'HBO' },
  { id: 3186, title: 'Max' },
  { id: 3353, title: 'Peacock' },
  { id: 4330, title: 'Paramount+' },
  { id: 174, title: 'AMC' },
  { id: 88, title: 'FX' },
  { id: 67, title: 'Showtime' },
  { id: 318, title: 'Starz' },
  { id: 80, title: 'Adult Swim' },
  { id: 56, title: 'Cartoon Network' },
  { id: 6, title: 'NBC' },
  { id: 2, title: 'ABC' },
  { id: 16, title: 'CBS' },
  { id: 19, title: 'FOX' },
  { id: 4, title: 'BBC One' },
];

export function isDiscoverNetworkId(id: number): boolean {
  return DISCOVER_NETWORKS.some((n) => n.id === id);
}

export function mapSeerrStatus(code: number | undefined): MediaAvailabilityStatus {
  switch (code) {
    case 2:
      return 'pending';
    case 3:
      return 'processing';
    case 4:
      return 'partially_available';
    case 5:
      return 'available';
    default:
      return 'unknown';
  }
}

export function mapSeerrRequestStatus(code: number | undefined): SeerrRequestStatus {
  switch (code) {
    case 1:
      return 'pending';
    case 2:
      return 'approved';
    case 3:
      return 'declined';
    case 4:
      return 'failed';
    case 5:
      return 'completed';
    default:
      return 'pending';
  }
}

export function mapSeerrIssueTypeToCode(issueType: SeerrIssueType): number {
  switch (issueType) {
    case 'video':
      return 1;
    case 'audio':
      return 2;
    case 'subtitle':
      return 3;
    case 'other':
      return 4;
  }
}

export function mapSeerrIssueCodeToType(code: number | undefined): SeerrIssueType {
  switch (code) {
    case 1:
      return 'video';
    case 2:
      return 'audio';
    case 3:
      return 'subtitle';
    default:
      return 'other';
  }
}

export function resolveTmdbImageUrl(
  imagePath: string | null | undefined,
  baseUrl: string,
): string | null {
  if (!imagePath || typeof imagePath !== 'string') {
    return null;
  }
  const trimmed = imagePath.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `${baseUrl}${trimmed}`;
  }
  return null;
}

export function normalizeMediaItems(
  rawResults: RawSeerrResult[],
  fallbackType: MediaRequestType | null,
): SeerrMediaItem[] {
  const results: SeerrMediaItem[] = [];
  for (const item of rawResults) {
    const mediaType: MediaRequestType | null =
      item.mediaType === 'movie' || item.mediaType === 'tv' ? item.mediaType : fallbackType;
    const title = (item.title ?? item.name ?? '').trim();
    if (!mediaType || !item.id || item.id <= 0 || title.length === 0) {
      continue;
    }

    results.push({
      id: item.id,
      mediaType,
      title,
      overview: typeof item.overview === 'string' ? item.overview.trim() : '',
      releaseDate:
        (typeof item.releaseDate === 'string' && item.releaseDate) ||
        (typeof item.firstAirDate === 'string' && item.firstAirDate) ||
        null,
      posterUrl: resolveTmdbImageUrl(item.posterPath, TMDB_POSTER_BASE),
      backdropUrl: resolveTmdbImageUrl(item.backdropPath, TMDB_BACKDROP_BASE),
      voteAverage:
        typeof item.voteAverage === 'number' && Number.isFinite(item.voteAverage)
          ? Math.round(item.voteAverage * 10) / 10
          : null,
      status: mapSeerrStatus(item.mediaInfo?.status),
    });
  }
  return results;
}

export function nullableText(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function toNullableNonNegInt(val: unknown): number | null {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 ? val : null;
}
