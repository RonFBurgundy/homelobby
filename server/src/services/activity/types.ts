import type { ActivityItem, ActivityKind, AuthUser } from '@homelobby/shared';

/** An activity record as a source produces it, before the service stamps `sourceId`. */
export type ActivitySourceItem = Omit<ActivityItem, 'sourceId'>;

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface ActivityLogger {
  warn(obj: object, msg: string): void;
}

/**
 * One integration's contribution to the unified activity feed.
 * Implementations MUST only return `user`'s own activity; a user the upstream cannot map
 * must yield an empty list.
 */
export interface ActivitySource {
  /** Slug, unique across the registry. */
  readonly id: string;
  /** Integration (or `homelobby`) that owns this source. */
  readonly serviceSlug: string;
  /** Activity kinds this source can emit; used to skip it when a `kinds` filter excludes it. */
  readonly kinds: readonly ActivityKind[];
  isConfigured(): boolean;
  /**
   * Must only return `user`'s own activity. `kinds` is the feed's kind filter: a source may apply
   * it before `limit`, or ignore it (the service filters the results either way).
   */
  list(
    user: AuthUser,
    opts: { readonly limit: number; readonly kinds?: readonly ActivityKind[] },
  ): Promise<ActivitySourceItem[]>;
  /**
   * Optional: exact all-time totals of `user`'s own activity (over what the source retains).
   * A returned `(kind, serviceSlug)` pair is exact, and a zero count is meaningful. Every
   * `serviceSlug` that appears in the rows is taken from these totals alone, so a source
   * returning one must report all of its non-zero kinds for it. Fetched items of any
   * `serviceSlug` not returned are counted instead.
   */
  countByKind?(user: AuthUser): Promise<
    ReadonlyArray<{
      readonly kind: ActivityKind;
      readonly serviceSlug: string;
      readonly count: number;
    }>
  >;
}

export interface ActivitySourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: ActivitySource): void;
  list(): readonly ActivitySource[];
}
