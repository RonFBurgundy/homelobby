import type { MediaAvailabilityStatus, MediaRequestType } from '@homelobby/shared';

/** A movie or show, identified the way the request backends do: by TMDB id. */
export interface MediaAvailabilityQuery {
  readonly mediaType: MediaRequestType;
  readonly id: number;
}

export function mediaAvailabilityKey(query: MediaAvailabilityQuery): string {
  return `${query.mediaType}:${query.id}`;
}

/**
 * A library that can say which movies and shows it already holds, independent of the request
 * backend. New libraries plug in by implementing this and registering it; routes never change.
 */
export interface MediaAvailabilitySource {
  /** Slug, unique across the registry, e.g. `jellyfin`. */
  readonly id: string;
  isConfigured(): boolean;
  /** Keys (`mediaAvailabilityKey`) of the queries this library holds. A throw skips this source only. */
  findAvailable(queries: readonly MediaAvailabilityQuery[]): Promise<ReadonlySet<string>>;
}

export interface MediaAvailabilitySourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: MediaAvailabilitySource): void;
  list(): readonly MediaAvailabilitySource[];
  /** Configured sources only. */
  configured(): readonly MediaAvailabilitySource[];
}

/** The part of an item the overlay reads and may raise. */
export interface MediaAvailabilityItem {
  readonly id: number;
  readonly mediaType: MediaRequestType;
  readonly status: MediaAvailabilityStatus;
}

export interface MediaAvailabilityLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}
