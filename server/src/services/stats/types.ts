import type { AuthUser, UserStat } from '@homelobby/shared';
import type { FeatureScoped } from '../features/visibility.js';
import type { StatsProvider } from '../../providers/types.js';

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface UserStatLogger {
  warn(obj: object, msg: string): void;
}

/**
 * One integration's contribution to the Discover footer. `getStats` must only ever return data
 * belonging to `user`; a user the upstream cannot map yields an empty list.
 * Adding an integration means writing one of these and one `register.userStats` hook.
 */
export interface UserStatProvider extends FeatureScoped {
  /** Slug, unique across the registry. */
  readonly id: string;
  /** Integration (or `homelobby`) the stats come from. */
  readonly serviceSlug: string;
  isConfigured(): boolean;
  /** Stat ids need only be unique within the provider; the service namespaces them. */
  getStats(user: AuthUser): Promise<UserStat[]>;
}

export interface UserStatProviderRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(provider: UserStatProvider): void;
  list(): readonly UserStatProvider[];
}

/**
 * Where one user's own watch statistics page (`/api/stats/me`) and history come from. A source
 * answers only for users it can map to an upstream account; the first configured source that
 * `handles` the user serves them. Adding an integration means one of these and one `register` hook.
 */
export type PersonalStatsProvider = Pick<
  StatsProvider,
  'getStatsForUser' | 'getHistoryForUser' | 'clearCache'
>;

export interface PersonalStatsSource extends FeatureScoped {
  /** Slug, unique across the registry. */
  readonly id: string;
  /** Integration the stats come from. */
  readonly serviceSlug: string;
  isConfigured(): boolean;
  /** True when this source can map `user` to an account on its upstream. */
  handles(user: AuthUser): boolean;
  readonly provider: PersonalStatsProvider;
}

export interface PersonalStatsSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: PersonalStatsSource): void;
  list(): readonly PersonalStatsSource[];
}
