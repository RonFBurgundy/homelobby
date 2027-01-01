import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import {
  DEFAULT_USER_PREFERENCES,
  DiscoverLayoutRowPrefSchema,
  UserPreferencesSchema,
  type AdminActivityUser,
  type AuthUser,
  type DiscoverLayoutRowPref,
  type UserPreferences,
  type UserRole,
} from '@homelobby/shared';
import { warnCorruptValue } from './corruptData.js';
import { MIGRATIONS } from './migrations/index.js';

interface UserRow {
  readonly id: number;
  readonly plex_user_id: string | null;
  readonly auth_provider: string;
  readonly username: string;
  readonly email: string | null;
  readonly email_verified: number;
  readonly thumb: string | null;
  readonly role: UserRole;
  readonly subject: string | null;
}

/**
 * SQL scalar expression (for a `users` row aliased `u`) yielding the user's stable subject
 * `"<provider>:<externalId>"`. The value is stored once, at account creation, from the primary
 * identity (migration 45 backfills older rows) and is never recomputed.
 */
export const USER_SUBJECT_SQL = 'u.subject';

/**
 * Picks a username no other user (case-insensitively) holds. A taken name becomes
 * `<name>-<provider>`, then `<name>-<provider>-2`, `-3` and so on. `excludeUserId` is the user
 * being renamed (their own current name never counts as taken); pass 0 for a new user.
 */
export function pickUniqueUsername(
  db: Database.Database,
  desired: string,
  provider: string,
  excludeUserId: number,
): string {
  const taken = db.prepare<[string, number]>(
    'SELECT 1 FROM users WHERE lower(username) = lower(?) AND id != ? LIMIT 1',
  );
  const base = desired.length > 0 ? desired : provider;
  if (!taken.get(base, excludeUserId)) {
    return base;
  }
  const suffixed = `${base}-${provider}`;
  if (!taken.get(suffixed, excludeUserId)) {
    return suffixed;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${suffixed}-${n}`;
    if (!taken.get(candidate, excludeUserId)) {
      return candidate;
    }
  }
}

const SUBJECT_PROVIDER_PATTERN = /^[a-z][a-z0-9-]*$/;
const SUBJECT_EXTERNAL_ID_MAX = 200;

/** Builds a provider-qualified subject key; throws on a malformed provider or external id. */
export function subjectFor(provider: string, externalId: string): string {
  if (!SUBJECT_PROVIDER_PATTERN.test(provider)) {
    throw new Error('Invalid subject provider');
  }
  if (externalId.length < 1 || externalId.length > SUBJECT_EXTERNAL_ID_MAX) {
    throw new Error('Invalid subject external id');
  }
  return `${provider}:${externalId}`;
}

/** Splits a subject at the first colon; null when malformed. */
export function parseSubject(subject: string): { provider: string; externalId: string } | null {
  const idx = subject.indexOf(':');
  if (idx < 1) return null;
  const provider = subject.slice(0, idx);
  const externalId = subject.slice(idx + 1);
  if (!SUBJECT_PROVIDER_PATTERN.test(provider)) return null;
  if (externalId.length < 1 || externalId.length > SUBJECT_EXTERNAL_ID_MAX) return null;
  return { provider, externalId };
}

export interface UpsertUserInput {
  readonly plexUserId: string;
  readonly username: string;
  readonly email: string | null;
  readonly thumb: string | null;
  readonly role: UserRole;
}

function mapUserRow(row: UserRow): AuthUser {
  return {
    id: row.id,
    plexUserId: row.plex_user_id,
    authProvider: row.auth_provider,
    username: row.username,
    email: row.email,
    emailVerified: row.email_verified === 1,
    thumb: row.thumb,
    role: row.role,
    subject: row.subject,
  };
}

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  return db;
}

export function runMigrations(db: Database.Database): void {
  runMigrationsUpTo(db, Number.POSITIVE_INFINITY);
}

/** Test seam: apply migrations with `version <= maxVersion`. */
export function runMigrationsUpTo(db: Database.Database, maxVersion: number): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const hasMigrationStmt = db.prepare<[number], { version: number }>(
    'SELECT version FROM schema_migrations WHERE version = ?',
  );
  const recordMigrationStmt = db.prepare<[number, string, string]>(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  );

  for (const migration of MIGRATIONS) {
    if (migration.version > maxVersion) {
      continue;
    }
    const existing = hasMigrationStmt.get(migration.version);
    if (existing) {
      continue;
    }

    const applyMigration = db.transaction(() => {
      migration.up(db);
      recordMigrationStmt.run(migration.version, migration.name, new Date().toISOString());
      if (migration.foreignKeysOff) {
        const violations = db.pragma('foreign_key_check') as unknown[];
        if (violations.length > 0) {
          throw new Error(`Migration ${migration.name} left foreign key violations`);
        }
      }
    });

    if (migration.foreignKeysOff) {
      // PRAGMA foreign_keys is a no-op inside a transaction, so toggle it around the transaction.
      db.pragma('foreign_keys = OFF');
      try {
        applyMigration();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    } else {
      applyMigration();
    }
  }
}

/**
 * Creates or refreshes a Plex-primary user. A thin wrapper over {@link resolveIdentityUser} so every
 * sign-in shares one identity path (plex.tv account emails count as verified).
 */
export function upsertUser(db: Database.Database, input: UpsertUserInput): AuthUser {
  const result = resolveIdentityUser(
    db,
    {
      provider: 'plex',
      externalId: input.plexUserId,
      username: input.username,
      email: input.email,
      emailVerified: input.email !== null,
      thumb: input.thumb,
      role: input.role,
    },
    { matchByVerifiedEmail: false, autoRegister: true },
  );
  if (result.status !== 'ok') {
    throw new Error('Failed to upsert user');
  }
  const user = getUserById(db, result.userId);
  if (!user) {
    throw new Error('Failed to upsert user');
  }
  return user;
}

export interface ProviderIdentityInput {
  readonly provider: string;
  readonly externalId: string;
  readonly username: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly thumb: string | null;
  readonly role: UserRole;
}

export interface IdentitySignInPolicy {
  readonly matchByVerifiedEmail: boolean;
  readonly autoRegister: boolean;
}

export type IdentitySignInResult =
  | { readonly status: 'ok'; readonly userId: number; readonly linked: 'existing' | 'email' | 'created' }
  | { readonly status: 'not_registered' };

export type IdentityPreviewResult =
  | { readonly status: 'ok'; readonly userId: number; readonly linked: 'existing' | 'email' }
  | { readonly status: 'will_create'; readonly linked: 'created' }
  | { readonly status: 'not_registered' };

const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;
const MAX_EXTERNAL_ID_LENGTH = 200;

function assertValidProviderIdentity(identity: ProviderIdentityInput): void {
  if (
    !PROVIDER_ID_PATTERN.test(identity.provider) ||
    identity.externalId.length === 0 ||
    identity.externalId.length > MAX_EXTERNAL_ID_LENGTH
  ) {
    throw new Error('Invalid provider identity');
  }
}

/**
 * Read-only counterpart to {@link resolveIdentityUser}: computes the matching decision without
 * linking an identity or creating a user, so callers can defer writes until a second factor passes.
 */
export function previewIdentityUser(
  db: Database.Database,
  identity: ProviderIdentityInput,
  policy: IdentitySignInPolicy,
): IdentityPreviewResult {
  assertValidProviderIdentity(identity);

  const existing = db
    .prepare<[string, string], { readonly user_id: number }>(
      'SELECT user_id FROM user_auth_identities WHERE provider = ? AND external_id = ?',
    )
    .get(identity.provider, identity.externalId);
  if (existing) {
    return { status: 'ok', userId: existing.user_id, linked: 'existing' };
  }

  const emailVerified = identity.email !== null && identity.emailVerified ? 1 : 0;
  if (policy.matchByVerifiedEmail && emailVerified === 1 && identity.email) {
    const matches = db
      .prepare<[string, string], { readonly id: number }>(
        `SELECT u.id FROM users u
         WHERE lower(u.email) = lower(?) AND u.email_verified = 1
           AND NOT EXISTS (SELECT 1 FROM user_auth_identities i WHERE i.user_id = u.id AND i.provider = ?)
         LIMIT 2`,
      )
      .all(identity.email, identity.provider);
    const [match] = matches;
    if (matches.length === 1 && match) {
      return { status: 'ok', userId: match.id, linked: 'email' };
    }
  }

  if (policy.autoRegister) {
    return { status: 'will_create', linked: 'created' };
  }

  return { status: 'not_registered' };
}

/**
 * Resolve (and link or create) the local user for a provider identity, in one transaction.
 * Order: existing identity, then single verified-email match, then auto-register, else not_registered.
 */
export function resolveIdentityUser(
  db: Database.Database,
  identity: ProviderIdentityInput,
  policy: IdentitySignInPolicy,
  now: Date = new Date(),
): IdentitySignInResult {
  assertValidProviderIdentity(identity);

  const ts = now.toISOString();
  const emailVerified = identity.email !== null && identity.emailVerified ? 1 : 0;
  const run = db.transaction((): IdentitySignInResult => {
    // A Plex identity also fills users.plex_user_id (when still empty) so Plex-backed integrations work.
    const adoptPlexId = (userId: number): void => {
      if (identity.provider !== 'plex') return;
      db.prepare<[string, number, string]>(
        `UPDATE users SET plex_user_id = ? WHERE id = ? AND plex_user_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM users WHERE plex_user_id = ?)`,
      ).run(identity.externalId, userId, identity.externalId);
    };

    const existing = db
      .prepare<[string, string], { readonly user_id: number }>(
        'SELECT user_id FROM user_auth_identities WHERE provider = ? AND external_id = ?',
      )
      .get(identity.provider, identity.externalId);
    if (existing) {
      const owner = db
        .prepare<[number], { readonly auth_provider: string; readonly username: string }>(
          'SELECT auth_provider, username FROM users WHERE id = ?',
        )
        .get(existing.user_id);
      if (owner?.auth_provider === identity.provider) {
        // The account's primary provider owns role and profile. A rename that would collide is skipped.
        let username = owner.username;
        if (identity.username !== owner.username) {
          const clash = db
            .prepare<[string, number], { readonly id: number }>(
              'SELECT id FROM users WHERE lower(username) = lower(?) AND id != ? LIMIT 1',
            )
            .get(identity.username, existing.user_id);
          if (clash) {
            console.warn(
              JSON.stringify({
                level: 'warn',
                msg: 'Skipped username update: name already belongs to another user',
                userId: existing.user_id,
                provider: identity.provider,
              }),
            );
          } else if (identity.username.length > 0) {
            username = identity.username;
          }
        }
        // A bootstrap admin (first sign-in on an install no provider can grant admin on) is sticky: the
        // provider's role never demotes it. No in-app action demotes users today; if one is added it
        // must also clear admin_bootstrap.
        db.prepare<[string, string | null, number, string | null, UserRole, string, string, number]>(
          `UPDATE users SET username = ?, email = ?, email_verified = ?, thumb = ?,
             role = CASE WHEN admin_bootstrap = 1 THEN 'admin' ELSE ? END, updated_at = ?, last_login_at = ?
           WHERE id = ?`,
        ).run(username, identity.email, emailVerified, identity.thumb, identity.role, ts, ts, existing.user_id);
      } else {
        // A secondary identity (linked by email) must not change role or profile.
        db.prepare<[string, number]>('UPDATE users SET last_login_at = ? WHERE id = ?').run(ts, existing.user_id);
      }
      db.prepare<[string | null, number, string, string, string]>(
        'UPDATE user_auth_identities SET email = ?, email_verified = ?, updated_at = ? WHERE provider = ? AND external_id = ?',
      ).run(identity.email, emailVerified, ts, identity.provider, identity.externalId);
      adoptPlexId(existing.user_id);
      return { status: 'ok', userId: existing.user_id, linked: 'existing' };
    }

    const insertIdentity = (userId: number): void => {
      db.prepare<[string, string, number, string | null, number, string, string]>(
        `INSERT INTO user_auth_identities (provider, external_id, user_id, email, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(identity.provider, identity.externalId, userId, identity.email, emailVerified, ts, ts);
    };

    if (policy.matchByVerifiedEmail && emailVerified === 1 && identity.email) {
      // Only an account whose own email is verified can be a link target, and never one that already
      // has an identity from this provider (a second IdP account must not take it over).
      const matches = db
        .prepare<[string, string], { readonly id: number }>(
          `SELECT u.id FROM users u
           WHERE lower(u.email) = lower(?) AND u.email_verified = 1
             AND NOT EXISTS (SELECT 1 FROM user_auth_identities i WHERE i.user_id = u.id AND i.provider = ?)
           LIMIT 2`,
        )
        .all(identity.email, identity.provider);
      const [match] = matches;
      if (matches.length === 1 && match) {
        insertIdentity(match.id);
        adoptPlexId(match.id);
        db.prepare<[string, number]>('UPDATE users SET last_login_at = ? WHERE id = ?').run(ts, match.id);
        return { status: 'ok', userId: match.id, linked: 'email' };
      }
    }

    if (policy.autoRegister) {
      const plexUserId = identity.provider === 'plex' ? identity.externalId : null;
      const username = pickUniqueUsername(db, identity.username, identity.provider, 0);
      const subject = subjectFor(identity.provider, identity.externalId);
      const created = db
        .prepare<[string | null, string, string | null, number, string | null, UserRole, string, string, string, string, string], { readonly id: number }>(
          `INSERT INTO users (plex_user_id, username, email, email_verified, thumb, role, created_at, updated_at, last_login_at, auth_provider, subject)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING id`,
        )
        .get(plexUserId, username, identity.email, emailVerified, identity.thumb, identity.role, ts, ts, ts, identity.provider, subject);
      if (!created) {
        throw new Error('Failed to create user');
      }
      insertIdentity(created.id);
      return { status: 'ok', userId: created.id, linked: 'created' };
    }

    return { status: 'not_registered' };
  });

  return run();
}

/** True when at least one local user has the admin role. */
export function hasAdminUser(db: Database.Database): boolean {
  return db.prepare<[], { readonly found: number }>("SELECT 1 AS found FROM users WHERE role = 'admin' LIMIT 1").get() !== undefined;
}

/**
 * Promote a user to a sticky admin only while no admin exists. A single conditional UPDATE, so two
 * concurrent first sign-ins cannot both win. Returns true when this call made the user an admin.
 */
export function promoteFirstAdmin(db: Database.Database, userId: number, now: Date = new Date()): boolean {
  const result = db
    .prepare<[string, number]>(
      `UPDATE users SET role = 'admin', admin_bootstrap = 1, updated_at = ?
       WHERE id = ? AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')`,
    )
    .run(now.toISOString(), userId);
  return result.changes === 1;
}

export function listUserIdentities(
  db: Database.Database,
  userId: number,
): { provider: string; externalId: string; email: string | null }[] {
  return db
    .prepare<[number], { readonly provider: string; readonly external_id: string; readonly email: string | null }>(
      'SELECT provider, external_id, email FROM user_auth_identities WHERE user_id = ? ORDER BY provider ASC',
    )
    .all(userId)
    .map((r) => ({ provider: r.provider, externalId: r.external_id, email: r.email }));
}


export function getUserById(db: Database.Database, userId: number): AuthUser | null {
  const stmt = db.prepare<[number], UserRow>(
    `SELECT u.id, u.plex_user_id, u.auth_provider, u.username, u.email, u.email_verified, u.thumb, u.role, ${USER_SUBJECT_SQL} AS subject FROM users u WHERE u.id = ?`,
  );
  const row = stmt.get(userId);
  return row ? mapUserRow(row) : null;
}

/** Role of the local user behind every known `<provider>:<externalId>` identity. */
export function mapSubjectRoles(db: Database.Database): Map<string, UserRole> {
  const roles = new Map<string, UserRole>();
  const rows = db
    .prepare<[], { readonly provider: string; readonly external_id: string; readonly role: UserRole }>(
      `SELECT i.provider, i.external_id, u.role
       FROM user_auth_identities i JOIN users u ON u.id = i.user_id`,
    )
    .all();
  for (const row of rows) {
    roles.set(`${row.provider}:${row.external_id}`, row.role);
  }
  for (const user of listUsers(db)) {
    if (user.subject !== null && !roles.has(user.subject)) {
      roles.set(user.subject, user.role);
    }
  }
  return roles;
}

export function listUsers(db: Database.Database): AuthUser[] {
  const rows = db
    .prepare<[], UserRow>(
      `SELECT u.id, u.plex_user_id, u.auth_provider, u.username, u.email, u.email_verified, u.thumb, u.role, ${USER_SUBJECT_SQL} AS subject FROM users u ORDER BY u.id ASC`,
    )
    .all();
  return rows.map(mapUserRow);
}

interface AdminActivityUserRow {
  readonly id: number;
  readonly username: string;
  readonly thumb: string | null;
  readonly role: UserRole;
  readonly last_login_at: string | null;
}

export function listUsersForActivity(db: Database.Database): AdminActivityUser[] {
  const rows = db
    .prepare<[], AdminActivityUserRow>(
      'SELECT id, username, thumb, role, last_login_at FROM users ORDER BY username COLLATE NOCASE ASC',
    )
    .all();
  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    thumb: row.thumb,
    role: row.role,
    lastLoginAt: row.last_login_at,
  }));
}

export function listPlexUsernamesMap(db: Database.Database): Map<string, string> {
  const rows = db
    .prepare<[], { readonly plex_user_id: string; readonly username: string }>(
      'SELECT plex_user_id, username FROM users WHERE plex_user_id IS NOT NULL',
    )
    .all();
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.plex_user_id, row.username);
  }
  return map;
}

const DiscoverLayoutRowsDbSchema = z.array(DiscoverLayoutRowPrefSchema);

export function getUserDiscoverLayout(
  db: Database.Database,
  userId: number,
): DiscoverLayoutRowPref[] {
  const row = db
    .prepare<[number], { readonly layout_json: string }>(
      'SELECT layout_json FROM user_discover_layout WHERE user_id = ?',
    )
    .get(userId);
  if (!row) {
    return [];
  }
  try {
    const parsedJson: unknown = JSON.parse(row.layout_json);
    const parsed = DiscoverLayoutRowsDbSchema.safeParse(parsedJson);
    if (!parsed.success) {
      warnCorruptValue('user_discover_layout', 'layout_json', userId, 'schema_mismatch');
      return [];
    }
    return parsed.data;
  } catch (err) {
    warnCorruptValue('user_discover_layout', 'layout_json', userId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

export function setUserDiscoverLayout(
  db: Database.Database,
  userId: number,
  rows: readonly DiscoverLayoutRowPref[],
): DiscoverLayoutRowPref[] {
  const seen = new Set<string>();
  const normalized: DiscoverLayoutRowPref[] = [];
  for (const row of rows) {
    const key = row.key.trim();
    if (key.length === 0 || seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push({ key, hidden: Boolean(row.hidden) });
  }

  const now = new Date().toISOString();
  db.prepare<[number, string, string]>(
    `
    INSERT INTO user_discover_layout (user_id, layout_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      layout_json = excluded.layout_json,
      updated_at = excluded.updated_at
    `,
  ).run(userId, JSON.stringify(normalized), now);

  return normalized;
}

export type PreferencesWarning = (details: { readonly userId: number; readonly reason: string }) => void;

function defaultPreferences(): UserPreferences {
  return {
    ...DEFAULT_USER_PREFERENCES,
    hiddenServices: [],
    notificationEmail: {},
    notificationWebhook: {},
    notificationApprise: {},
    appriseTags: [],
  };
}

export function getUserPreferences(
  db: Database.Database,
  userId: number,
  onInvalid?: PreferencesWarning,
): UserPreferences {
  const row = db
    .prepare<[number], { readonly prefs_json: string }>(
      'SELECT prefs_json FROM user_preferences WHERE user_id = ?',
    )
    .get(userId);
  if (!row) {
    return defaultPreferences();
  }
  let reason: string;
  try {
    const parsed = UserPreferencesSchema.safeParse(JSON.parse(row.prefs_json));
    if (parsed.success) {
      return parsed.data;
    }
    reason = 'stored preferences failed schema validation';
  } catch (error) {
    reason = `stored preferences are not valid JSON: ${error instanceof Error ? error.name : 'unknown error'}`;
  }
  onInvalid?.({ userId, reason });
  return defaultPreferences();
}

export function updateUserPreferences(
  db: Database.Database,
  userId: number,
  patch: Partial<UserPreferences>,
  onInvalid?: PreferencesWarning,
): UserPreferences {
  const current = getUserPreferences(db, userId, onInvalid);
  const seen = new Set<string>();
  const hiddenServices: string[] = [];
  for (const raw of patch.hiddenServices ?? current.hiddenServices) {
    const slug = raw.trim();
    if (slug.length === 0 || seen.has(slug)) {
      continue;
    }
    seen.add(slug);
    hiddenServices.push(slug);
  }
  const merged: UserPreferences = {
    density: patch.density ?? current.density,
    hiddenServices,
    notificationEmail: { ...current.notificationEmail, ...(patch.notificationEmail ?? {}) },
    notificationWebhook: {
      ...current.notificationWebhook,
      ...(patch.notificationWebhook ?? {}),
    },
    notificationApprise: {
      ...current.notificationApprise,
      ...(patch.notificationApprise ?? {}),
    },
    appriseTags: [...new Set(patch.appriseTags ?? current.appriseTags)],
  };
  db.prepare<[number, string, string]>(
    `
    INSERT INTO user_preferences (user_id, prefs_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      prefs_json = excluded.prefs_json,
      updated_at = excluded.updated_at
    `,
  ).run(userId, JSON.stringify(merged), new Date().toISOString());
  return merged;
}
