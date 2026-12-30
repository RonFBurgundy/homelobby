import type { AuthUser, PersonHit, PersonPage, PersonRole } from '@homelobby/shared';
import type { FeatureScoped } from '../features/visibility.js';

/** A person search hit as a source produces it, before the service stamps `sourceId`. */
export type PersonSourceHit = Omit<PersonHit, 'sourceId'>;

/** A person page as a source produces it, before the service stamps `sourceId`. */
export type PersonSourcePage = Omit<PersonPage, 'sourceId'>;

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface PeopleLogger {
  warn(obj: object, msg: string): void;
}

/**
 * One integration's contribution to People search and person detail pages.
 * Implementations MUST respect `viewer`: availability is viewer-independent,
 * while request state may be viewer-specific.
 */
export interface PersonSource extends FeatureScoped {
  /** Slug, unique across the registry. */
  readonly id: string;
  readonly label: string;
  readonly roles: readonly PersonRole[];
  isConfigured(): boolean;
  /** Must respect `viewer` (availability is viewer-independent; request state may be viewer-specific). */
  search(viewer: AuthUser, query: string, signal: AbortSignal): Promise<PersonSourceHit[]>;
  /** Must respect `viewer` (availability is viewer-independent; request state may be viewer-specific). */
  getPerson(viewer: AuthUser, id: string, signal: AbortSignal): Promise<PersonSourcePage | null>;
}

export interface PersonSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: PersonSource): void;
  list(): readonly PersonSource[];
  get(id: string): PersonSource | undefined;
}
