import type { AuthUser, SetupItem } from '@homelobby/shared';

/** A setup item as a source produces it, before the service stamps `sourceId`. */
export type SetupSourceItem = Omit<SetupItem, 'sourceId'>;

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface SetupLogger {
  warn(obj: object, msg: string): void;
}

/**
 * One integration's or subsystem's contribution to per-user setup status.
 * Implementations MUST only return `user`'s own rows and MUST NEVER expose secrets.
 */
export interface SetupSource {
  /** Slug, unique across the registry. */
  readonly id: string;
  isConfigured(): boolean;
  /** Must only return `user`'s own setup items. */
  list(user: AuthUser): Promise<SetupSourceItem[]>;
}

export interface SetupSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: SetupSource): void;
  list(): readonly SetupSource[];
}
