import type Database from 'better-sqlite3';
import type { AuthUser } from '@homelobby/shared';
import { getUserById, hasAdminUser, promoteFirstAdmin } from '../../db/index.js';
import type { AuthProviderRegistry } from './types.js';

export interface AdminBootstrapLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface AdminBootstrap {
  /** True while no admin exists and no configured provider can grant admin on its own. */
  isActive(): boolean;
  /**
   * Called when a session is about to be created. Promotes `user` to a sticky admin when bootstrap is
   * active; returns the refreshed user, or the input unchanged when nothing happened.
   */
  promoteIfFirst(user: AuthUser, providerId: string): AuthUser;
  /** Log the bootstrap state (a warning while active, a hint when no admin exists otherwise). */
  logStatus(options?: { readonly force?: boolean }): void;
}

const LOG_INTERVAL_MS = 10 * 60 * 1000;

export function createAdminBootstrap(options: {
  readonly db: Database.Database;
  readonly registry: AuthProviderRegistry;
  readonly logger: AdminBootstrapLogger;
  readonly now?: () => number;
}): AdminBootstrap {
  const { db, registry, logger } = options;
  const now = options.now ?? ((): number => Date.now());
  let lastLoggedAt = Number.NEGATIVE_INFINITY;

  const providerCanGrantAdmin = (): boolean =>
    registry.list().some((adapter) => adapter.canGrantAdmin?.() === true);

  const isActive = (): boolean => !hasAdminUser(db) && !providerCanGrantAdmin();

  return {
    isActive,
    promoteIfFirst(user, providerId) {
      if (user.role === 'admin' || !isActive()) {
        return user;
      }
      if (!promoteFirstAdmin(db, user.id)) {
        return user;
      }
      logger.info(
        { event: 'admin_bootstrap', userId: user.id, username: user.username, provider: providerId },
        'First sign-in promoted to admin',
      );
      return getUserById(db, user.id) ?? user;
    },
    logStatus(opts) {
      const at = now();
      if (opts?.force !== true && at - lastLoggedAt < LOG_INTERVAL_MS) {
        return;
      }
      if (hasAdminUser(db)) {
        return;
      }
      lastLoggedAt = at;
      if (providerCanGrantAdmin()) {
        logger.info(
          { event: 'admin_missing' },
          'No admin yet: sign in as the Plex server owner, a Jellyfin administrator or an Emby administrator, or set OIDC admin groups',
        );
        return;
      }
      logger.warn(
        { event: 'admin_bootstrap_open' },
        'No admin yet: the next person to sign in becomes the admin',
      );
    },
  };
}
