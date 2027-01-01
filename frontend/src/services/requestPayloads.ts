import type { CreateBookRequest, CreateMusicRequest } from '@homelobby/shared';
import { clampList, clampText } from '../lib/payloadLimits';

/** A URL cannot be truncated usefully, so one over the limit is dropped. */
function urlOrNull(value: string | null, max: number): string | null {
  return value !== null && value.trim().length > max ? null : value;
}

/** Fits a book request to the `CreateBookRequestSchema` limits. */
export function toBookRequestPayload(input: CreateBookRequest): CreateBookRequest {
  const { publishYear, seriesName } = input;
  return {
    ...input,
    title: clampText(input.title, 240),
    authors: clampList(input.authors, 20, 120),
    seriesName: seriesName === null ? null : clampText(seriesName, 160),
    coverUrl: urlOrNull(input.coverUrl, 500),
    sourceUrl: urlOrNull(input.sourceUrl, 500),
    publishYear:
      publishYear !== null && (publishYear < 1000 || publishYear > 2200) ? null : publishYear,
  };
}

/** Fits a music request to the `CreateMusicRequestSchema` limits. */
export function toMusicRequestPayload(input: CreateMusicRequest): CreateMusicRequest {
  return {
    ...input,
    title: clampText(input.title, 200),
    artist: clampText(input.artist, 200),
    album: input.album === null ? null : clampText(input.album, 200),
    coverUrl: urlOrNull(input.coverUrl, 500),
  };
}
