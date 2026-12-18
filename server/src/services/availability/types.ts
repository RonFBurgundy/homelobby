import type { BookRequestRecord } from '@homelobby/shared';

export interface AvailabilityEntry {
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
}

/**
 * A library that can tell whether a requested item is already available.
 * New libraries plug in by implementing this and registering it.
 */
export interface AvailabilityChecker {
  /** Slug, e.g. `calibre-web`. */
  readonly id: string;
  /** Request kinds this checker can satisfy, e.g. `['ebook']`. */
  readonly kinds: readonly string[];
  isConfigured(): boolean;
  search(query: string): Promise<ReadonlyArray<AvailabilityEntry>>;
}

export interface AvailabilityCheckerRegistry {
  register(checker: AvailabilityChecker): void;
  list(): readonly AvailabilityChecker[];
  /** All configured checkers able to satisfy `kind` (several allowed). */
  forKind(kind: string): readonly AvailabilityChecker[];
}

/**
 * Reacts to a book request that just became available (it was found in a library). Listeners run
 * in registration order; one that throws stops later ones and leaves the request undelivered so
 * the reconciler retries it, so a listener whose failure must not block delivery handles it itself.
 */
export interface AvailabilityListener {
  /** Slug, e.g. `book-notification`. */
  readonly id: string;
  onAvailable(record: BookRequestRecord): void | Promise<void>;
}

export interface AvailabilityListenerRegistry {
  register(listener: AvailabilityListener): void;
  list(): readonly AvailabilityListener[];
  /** Runs every listener in order, awaiting each; the first rejection propagates. */
  notify(record: BookRequestRecord): Promise<void>;
}
