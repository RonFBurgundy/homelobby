import type { SeriesGap } from '@homelobby/shared';

export interface CollectionGapLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface CollectionGapListOptions {
  /** Ask the source to rebuild instead of answering from its own cache. Admin action only. */
  readonly refresh?: boolean;
}

/** What one source reports: the series with something missing, plus how much is still unresolved. */
export interface CollectionGapListing {
  readonly gaps: readonly SeriesGap[];
  /** Series the source has not finished looking up (it answers again on the next call). */
  readonly pending: number;
  readonly generatedAt: string | null;
}

/**
 * Thrown by a source that cannot report right now. `reason` is shown to users, so it is fixed
 * text written by the adapter, never an upstream response body.
 */
export class CollectionGapUnavailableError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = 'CollectionGapUnavailableError';
    this.reason = reason;
  }
}

/**
 * A service that can say which volumes of the series in the library are missing (Shelfmark, ...).
 * Adding one means writing this and registering it from a descriptor's `register.collectionGaps`
 * hook; the service, routes and UI never change.
 */
export interface CollectionGapSource {
  /** Slug, unique across the registry; stamped on every gap it reports. */
  readonly id: string;
  readonly label: string;
  isConfigured(): boolean;
  /** Throws `CollectionGapUnavailableError` when it cannot report; any other throw is logged and shown generically. */
  list(options: CollectionGapListOptions): Promise<CollectionGapListing>;
}

export interface CollectionGapSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: CollectionGapSource): void;
  list(): readonly CollectionGapSource[];
  /** Configured sources only. */
  configured(): readonly CollectionGapSource[];
}
