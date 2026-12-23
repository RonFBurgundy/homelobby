import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import {
  getUserById,
  listUserIdentities,
  openDatabase,
  resolveIdentityUser,
  runMigrations,
  runMigrationsUpTo,
  upsertUser,
  type ProviderIdentityInput,
} from '../db/index.js';
import { createSession, getSessionByToken } from '../security/sessions.js';

const OPEN_POLICY = { matchByVerifiedEmail: true, autoRegister: true } as const;

function identity(overrides: Partial<ProviderIdentityInput> = {}): ProviderIdentityInput {
  return {
    provider: 'fake-idp',
    externalId: 'ext-1',
    username: 'Alice',
    email: 'alice@example.com',
    emailVerified: true,
    thumb: null,
    role: 'user',
    ...overrides,
  };
}

describe('auth identities', () => {
  let db: Database.Database | undefined;

  afterEach(() => {
    db?.close();
    db = undefined;
  });

  it('migration 31 preserves users, ids, sessions and child rows', () => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    runMigrationsUpTo(db, 30);

    const insertUser = db.prepare(
      `INSERT INTO users (plex_user_id, username, email, thumb, role, created_at, updated_at, last_login_at)
       VALUES (?, ?, ?, NULL, ?, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', NULL)`,
    );
    const a = Number(insertUser.run('plex-a', 'a', 'a@example.com', 'admin').lastInsertRowid);
    const b = Number(insertUser.run('plex-b', 'b', null, 'user').lastInsertRowid);
    db.prepare(
      `INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at, created_at, last_seen_at)
       VALUES ('hash-1', ?, 'csrf', '2999-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    ).run(b);
    db.prepare(`INSERT INTO user_discover_layout (user_id, layout_json, updated_at) VALUES (?, '[]', 'x')`).run(a);

    runMigrations(db);

    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    const users = db.prepare('SELECT id, plex_user_id, role, auth_provider FROM users ORDER BY id').all();
    expect(users).toEqual([
      { id: a, plex_user_id: 'plex-a', role: 'admin', auth_provider: 'plex' },
      { id: b, plex_user_id: 'plex-b', role: 'user', auth_provider: 'plex' },
    ]);
    expect(db.prepare('SELECT user_id FROM sessions WHERE token_hash = ?').get('hash-1')).toEqual({ user_id: b });
    expect(db.prepare('SELECT layout_json FROM user_discover_layout WHERE user_id = ?').get(a)).toEqual({
      layout_json: '[]',
    });
    const identities = db
      .prepare('SELECT provider, external_id, user_id, email FROM user_auth_identities ORDER BY user_id')
      .all();
    expect(identities).toEqual([
      { provider: 'plex', external_id: 'plex-a', user_id: a, email: 'a@example.com' },
      { provider: 'plex', external_id: 'plex-b', user_id: b, email: null },
    ]);
    // FK enforcement still cascades after the rebuild.
    db.prepare('DELETE FROM users WHERE id = ?').run(b);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('plex_user_id accepts multiple NULLs', () => {
    db = openDatabase(':memory:');
    const stmt = db.prepare(
      `INSERT INTO users (plex_user_id, username, role, created_at, updated_at) VALUES (NULL, ?, 'user', 't', 't')`,
    );
    expect(() => {
      stmt.run('one');
      stmt.run('two');
    }).not.toThrow();
  });

  it('upsertUser writes the plex identity row', () => {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-1',
      username: 'P',
      email: 'p@example.com',
      thumb: null,
      role: 'user',
    });
    expect(listUserIdentities(db, user.id)).toEqual([
      { provider: 'plex', externalId: 'plex-1', email: 'p@example.com' },
    ]);
    upsertUser(db, { plexUserId: 'plex-1', username: 'P', email: 'new@example.com', thumb: null, role: 'user' });
    expect(listUserIdentities(db, user.id)).toEqual([
      { provider: 'plex', externalId: 'plex-1', email: 'new@example.com' },
    ]);
  });

  it('sessions still resolve users created without a plex id', () => {
    db = openDatabase(':memory:');
    const result = resolveIdentityUser(db, identity(), OPEN_POLICY);
    if (result.status !== 'ok') throw new Error('expected ok');
    const { rawToken } = createSession(db, { userId: result.userId, ttlDays: 1 });
    expect(getSessionByToken(db, rawToken)?.user.plexUserId).toBeNull();
  });

  describe('resolveIdentityUser', () => {
    it('existing identity updates profile', () => {
      db = openDatabase(':memory:');
      const first = resolveIdentityUser(db, identity(), OPEN_POLICY);
      expect(first).toMatchObject({ status: 'ok', linked: 'created' });
      const second = resolveIdentityUser(
        db,
        identity({ username: 'Alice2', email: 'a2@example.com', role: 'admin' }),
        { matchByVerifiedEmail: false, autoRegister: false },
      );
      expect(second).toMatchObject({ status: 'ok', linked: 'existing' });
      if (first.status !== 'ok') throw new Error('expected ok');
      expect(getUserById(db, first.userId)).toMatchObject({ username: 'Alice2', email: 'a2@example.com', role: 'admin' });
      expect(listUserIdentities(db, first.userId)).toEqual([
        { provider: 'fake-idp', externalId: 'ext-1', email: 'a2@example.com' },
      ]);
    });

    it('verified email links to the single matching user without changing role', () => {
      db = openDatabase(':memory:');
      const plex = upsertUser(db, {
        plexUserId: 'plex-1',
        username: 'Alice',
        email: 'Alice@Example.com',
        thumb: null,
        role: 'user',
      });
      const result = resolveIdentityUser(db, identity({ role: 'admin', username: 'Other' }), OPEN_POLICY);
      expect(result).toEqual({ status: 'ok', userId: plex.id, linked: 'email' });
      expect(getUserById(db, plex.id)).toMatchObject({ role: 'user', username: 'Alice' });
      expect(listUserIdentities(db, plex.id).map((i) => i.provider)).toEqual(['fake-idp', 'plex']);
    });

    it('unverified email never links', () => {
      db = openDatabase(':memory:');
      const plex = upsertUser(db, { plexUserId: 'plex-1', username: 'A', email: 'alice@example.com', thumb: null, role: 'user' });
      const result = resolveIdentityUser(db, identity({ emailVerified: false }), OPEN_POLICY);
      expect(result).toMatchObject({ status: 'ok', linked: 'created' });
      if (result.status === 'ok') expect(result.userId).not.toBe(plex.id);
    });

    it('does not link when the email matches several users', () => {
      db = openDatabase(':memory:');
      upsertUser(db, { plexUserId: 'p1', username: 'A', email: 'alice@example.com', thumb: null, role: 'user' });
      upsertUser(db, { plexUserId: 'p2', username: 'B', email: 'ALICE@example.com', thumb: null, role: 'user' });
      expect(resolveIdentityUser(db, identity(), OPEN_POLICY)).toMatchObject({ linked: 'created' });
      db.close();
      db = openDatabase(':memory:');
      upsertUser(db, { plexUserId: 'p1', username: 'A', email: 'alice@example.com', thumb: null, role: 'user' });
      upsertUser(db, { plexUserId: 'p2', username: 'B', email: 'ALICE@example.com', thumb: null, role: 'user' });
      expect(resolveIdentityUser(db, identity(), { matchByVerifiedEmail: true, autoRegister: false })).toEqual({
        status: 'not_registered',
      });
    });

    it('autoRegister creates a user with NULL plex id and auth_provider set', () => {
      db = openDatabase(':memory:');
      const result = resolveIdentityUser(db, identity(), OPEN_POLICY);
      if (result.status !== 'ok') throw new Error('expected ok');
      expect(
        db.prepare('SELECT plex_user_id, auth_provider FROM users WHERE id = ?').get(result.userId),
      ).toEqual({ plex_user_id: null, auth_provider: 'fake-idp' });
    });

    it('autoRegister false yields not_registered', () => {
      db = openDatabase(':memory:');
      expect(resolveIdentityUser(db, identity(), { matchByVerifiedEmail: true, autoRegister: false })).toEqual({
        status: 'not_registered',
      });
      expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
    });

    it('rejects invalid provider identities', () => {
      db = openDatabase(':memory:');
      expect(() => resolveIdentityUser(db!, identity({ provider: 'Bad Provider' }), OPEN_POLICY)).toThrow('Invalid provider identity');
      expect(() => resolveIdentityUser(db!, identity({ externalId: '' }), OPEN_POLICY)).toThrow('Invalid provider identity');
      expect(() => resolveIdentityUser(db!, identity({ externalId: 'x'.repeat(201) }), OPEN_POLICY)).toThrow('Invalid provider identity');
    });

    it('fake provider round-trips: create then existing', () => {
      db = openDatabase(':memory:');
      const first = resolveIdentityUser(db, identity(), OPEN_POLICY);
      const again = resolveIdentityUser(db, identity(), { matchByVerifiedEmail: false, autoRegister: false });
      expect(first).toMatchObject({ linked: 'created' });
      expect(again).toMatchObject({ linked: 'existing' });
      if (first.status === 'ok' && again.status === 'ok') expect(again.userId).toBe(first.userId);
    });
  });
});
