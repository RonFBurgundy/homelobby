import type {
  MediaRequestType,
  SeerrMediaDetail,
  SeerrRequestRecord,
} from '@homelobby/shared';
import type { RawSeerrRequestItem } from '../types.js';
import {
  TMDB_POSTER_BASE,
  mapSeerrRequestStatus,
  mapSeerrStatus,
  resolveTmdbImageUrl,
} from './common.js';

export function mapRawRequestItem(
  item: RawSeerrRequestItem,
  detail: SeerrMediaDetail | null,
  requestedByViewer = false,
): SeerrRequestRecord | null {
  if (!item.id || item.id <= 0 || !item.media) {
    return null;
  }
  const mediaType: MediaRequestType | null =
    item.media.mediaType === 'movie' || item.media.mediaType === 'tv'
      ? item.media.mediaType
      : null;
  const mediaId = item.media.tmdbId;
  if (!mediaType || !mediaId || mediaId <= 0) {
    return null;
  }
  const inlineTitle = (item.media.title ?? item.media.name ?? '').trim();
  const title =
    inlineTitle.length > 0
      ? inlineTitle
      : detail?.title ?? `${mediaType === 'movie' ? 'Movie' : 'TV'} #${mediaId}`;

  const posterUrl =
    resolveTmdbImageUrl(item.media.posterPath, TMDB_POSTER_BASE) ?? detail?.posterUrl ?? null;

  const releaseDate =
    (typeof item.media.releaseDate === 'string' && item.media.releaseDate) ||
    (typeof item.media.firstAirDate === 'string' && item.media.firstAirDate) ||
    detail?.releaseDate ||
    null;

  const seasons = Array.isArray(item.seasons)
    ? item.seasons
        .map((s) => (typeof s === 'number' ? s : s.seasonNumber))
        .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
    : [];

  const requestedBy =
    (typeof item.requestedBy?.displayName === 'string' &&
      item.requestedBy.displayName.trim()) ||
    (typeof item.requestedBy?.plexUsername === 'string' &&
      item.requestedBy.plexUsername.trim()) ||
    (typeof item.requestedBy?.username === 'string' && item.requestedBy.username.trim()) ||
    (typeof item.requestedBy?.email === 'string' && item.requestedBy.email.trim()) ||
    null;

  return {
    id: item.id,
    mediaType,
    mediaId,
    title,
    posterUrl,
    releaseDate,
    status: mapSeerrRequestStatus(item.status),
    mediaStatus: mapSeerrStatus(item.media.status),
    is4k: Boolean(item.is4k),
    seasons,
    requestedBy,
    requestedByViewer,
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length > 0
        ? item.createdAt
        : new Date().toISOString(),
  };
}
