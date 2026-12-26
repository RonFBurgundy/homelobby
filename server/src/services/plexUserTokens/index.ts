import type Database from 'better-sqlite3';
import type { AuthUser } from '@homelobby/shared';
import type { CoreLogger } from '../../integrations/types.js';
import { createSecretBox, SecretBoxError } from '../../security/secretBox.js';
import { MFA_TICKET_TTL_MS } from '../auth/mfaTickets.js';

const SEAL_PURPOSE = 'plex-user-token';
const DEFAULT_PENDING_TTL_MS = MFA_TICKET_TTL_MS;
const MAX_PENDING_ENTRIES = 1000;

interface PendingEntry {
  readonly token: string;
  readonly expiresAt: number;
}

interface TokenRow {
  readonly plex_user_id: string;
  readonly sealed_token: string;
}

export interface PlexUserTokenStore {
  /** Hold a freshly issued token until the sign-in completes. In memory only. */
  stashPending(plexUserId: string, token: string): void;
  /** Called from the Plex provider's onSignIn: moves the pending token (if any) for user.plexUserId into the table. */
  commitPending(db: Database.Database, user: AuthUser): void;
  /** The user's token, or null. Ignores (and deletes) a row whose plex_user_id differs from user.plexUserId or whose seal no longer opens. */
  get(db: Database.Database, user: AuthUser): string | null;
  has(db: Database.Database, user: AuthUser): boolean;
  /** Forget the token (e.g. plex.tv answered 401). */
  remove(db: Database.Database, userId: number): void;
}

export interface CreatePlexUserTokenStoreOptions {
  readonly sessionSecret: string;
  readonly logger: CoreLogger;
  readonly now?: () => Date;
  readonly pendingTtlMs?: number;
}

export function createPlexUserTokenStore(opts: CreatePlexUserTokenStoreOptions): PlexUserTokenStore {
  const now = opts.now ?? (() => new Date());
  const pendingTtlMs = opts.pendingTtlMs ?? DEFAULT_PENDING_TTL_MS;
  const box = createSecretBox(opts.sessionSecret, SEAL_PURPOSE);
  const pending = new Map<string, PendingEntry>();

  function pruneExpired(nowMs: number): void {
    for (const [key, entry] of pending) {
      if (entry.expiresAt <= nowMs) {
        pending.delete(key);
      }
    }
  }

  function remove(db: Database.Database, userId: number): void {
    db.prepare('DELETE FROM plex_user_tokens WHERE user_id = ?').run(userId);
  }

  function get(db: Database.Database, user: AuthUser): string | null {
    const row = db
      .prepare('SELECT plex_user_id, sealed_token FROM plex_user_tokens WHERE user_id = ?')
      .get(user.id) as TokenRow | undefined;
    if (!row) return null;

    if (user.plexUserId === null || row.plex_user_id !== user.plexUserId) {
      remove(db, user.id);
      return null;
    }

    let plain: string | null;
    try {
      plain = box.open(row.sealed_token);
    } catch (err) {
      if (!(err instanceof SecretBoxError)) {
        throw err;
      }
      plain = null;
    }
    if (plain === null) {
      remove(db, user.id);
      opts.logger.warn(
        { userId: user.id, reason: 'unreadable' },
        'Stored Plex user token could not be opened; removed',
      );
      return null;
    }

    return plain;
  }

  return {
    stashPending(plexUserId: string, token: string): void {
      if (plexUserId.length === 0 || token.length === 0) return;
      const nowMs = now().getTime();
      pruneExpired(nowMs);
      pending.delete(plexUserId);
      while (pending.size >= MAX_PENDING_ENTRIES) {
        const oldestKey = pending.keys().next().value;
        if (oldestKey === undefined) break;
        pending.delete(oldestKey);
      }
      pending.set(plexUserId, { token, expiresAt: nowMs + pendingTtlMs });
    },

    commitPending(db: Database.Database, user: AuthUser): void {
      const nowDate = now();
      const nowMs = nowDate.getTime();
      pruneExpired(nowMs);
      if (user.plexUserId === null) return;
      const entry = pending.get(user.plexUserId);
      pending.delete(user.plexUserId);
      if (!entry || entry.expiresAt <= nowMs) return;

      const sealed = box.seal(entry.token);
      db.prepare(
        `INSERT INTO plex_user_tokens (user_id, plex_user_id, sealed_token, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           plex_user_id = excluded.plex_user_id,
           sealed_token = excluded.sealed_token,
           updated_at = excluded.updated_at`,
      ).run(user.id, user.plexUserId, sealed, nowDate.toISOString());
    },

    get,

    has(db: Database.Database, user: AuthUser): boolean {
      return get(db, user) !== null;
    },

    remove,
  };
}
