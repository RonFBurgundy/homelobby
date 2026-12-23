import type { MediaRequestType } from '@homelobby/shared';
import type { LibraryIndexService } from '../libraryIndex/service.js';
import {
  mediaAvailabilityKey,
  type MediaAvailabilityQuery,
  type MediaAvailabilitySource,
} from './types.js';

export interface LibraryIndexMediaFormat {
  /** Library index format that holds this media type, e.g. `movie`. */
  readonly format: string;
  /** Ref scheme the index stores this type's TMDB id under, e.g. `tmdb-movie`. */
  readonly scheme: string;
}

export interface CreateLibraryIndexMediaAvailabilitySourceOptions {
  readonly id: string;
  readonly libraryIndex: Pick<LibraryIndexService, 'lookup'>;
  readonly formats: Readonly<Record<MediaRequestType, LibraryIndexMediaFormat>>;
  readonly isConfigured: () => boolean;
}

/**
 * Availability from the library index: a title is held when an indexed item of the media type's
 * format carries its TMDB id as a ref. Matching is by id only, never by title, so a remake or a
 * same-named show cannot mark the wrong title as owned.
 */
export function createLibraryIndexMediaAvailabilitySource(
  options: CreateLibraryIndexMediaAvailabilitySourceOptions,
): MediaAvailabilitySource {
  const { id, libraryIndex, formats, isConfigured } = options;
  return {
    id,
    isConfigured,
    async findAvailable(queries: readonly MediaAvailabilityQuery[]): Promise<ReadonlySet<string>> {
      const held = new Set<string>();
      if (queries.length === 0) return held;
      const response = libraryIndex.lookup(
        queries.map((q) => ({ title: '', refs: { [formats[q.mediaType].scheme]: String(q.id) } })),
      );
      queries.forEach((query, i) => {
        const format = formats[query.mediaType].format;
        if ((response.itemMatches[i] ?? []).some((m) => m.format === format)) {
          held.add(mediaAvailabilityKey(query));
        }
      });
      return held;
    },
  };
}
