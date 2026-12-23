import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import {
  getUserById,
  openDatabase,
  resolveIdentityUser,
  runMigrations,
  runMigrationsUpTo,
  type ProviderIdentityInput,
} from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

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

function created(db: Database.Database, input: ProviderIdentityInput, policy = OPEN_POLICY): number {
  const result = resolveIdentityUser(db, input, policy);
  if (result.status !== 'ok') throw new Error('expected ok');
  return result.userId;
}

describe('sign-in identity hardening', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
    vi.restoreAllMocks();
  });

  describe('H1 unique usernames', () => {
    it('suffixes a colliding username with the provider, then a counter', () => {
      db = openDatabase(':memory:');
      const first = created(db, identity({ provider: 'plex', externalId: '1', username: 'admin', email: null }));
      const second = created(db, identity({ externalId: 'a', username: 'Admin', email: null }));
      const third = created(db, identity({ externalId: 'b', username: 'ADMIN', email: null }));
      const fourth = created(db, identity({ provider: 'jf', externalId: 'c', username: 'admin', email: null }));
      expect(getUserById(db, first)?.username).toBe('admin');
      expect(getUserById(db, second)?.username).toBe('Admin-fake-idp');
      expect(getUserById(db, third)?.username).toBe('ADMIN-fake-idp-2');
      expect(getUserById(db, fourth)?.username).toBe('admin-jf');
    });

    it('the database refuses a case-insensitive duplicate', () => {
      db = openDatabase(':memory:');
      created(db, identity({ username: 'bob', email: null }));
      expect(() =>
        db
          ?.prepare(
            `INSERT INTO users (username, role, created_at, updated_at, auth_provider) VALUES ('BOB', 'user', 'x', 'x', 'p')`,
          )
          .run(),
      ).toThrow(/UNIQUE/);
    });

    it('skips a primary-provider rename that would collide', () => {
      db = openDatabase(':memory:');
      created(db, identity({ externalId: 'a', username: 'carol', email: null }));
      const dave = created(db, identity({ externalId: 'b', username: 'dave', email: null }));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      created(db, identity({ externalId: 'b', username: 'Carol', email: null }));
      expect(getUserById(db, dave)?.username).toBe('dave');
      expect(warn).toHaveBeenCalled();
      created(db, identity({ externalId: 'b', username: 'dave2', email: null }));
      expect(getUserById(db, dave)?.username).toBe('dave2');
    });

    it('migration 45 renames pre-existing duplicates and adds the unique index', () => {
      db = new Database(':memory:');
      db.pragma('foreign_keys = ON');
      runMigrationsUpTo(db, 41);
      const ins = db.prepare(
        `INSERT INTO users (plex_user_id, username, email, role, created_at, updated_at, auth_provider)
         VALUES (?, ?, ?, 'user', 'x', 'x', ?)`,
      );
      const a = Number(ins.run('p1', 'Sam', 's@example.com', 'plex').lastInsertRowid);
      const b = Number(ins.run(null, 'sam', null, 'oidc').lastInsertRowid);
      const idn = db.prepare(
        `INSERT INTO user_auth_identities (provider, external_id, user_id, email, created_at, updated_at) VALUES (?, ?, ?, ?, 'x', 'x')`,
      );
      idn.run('plex', 'p1', a, 's@example.com');
      idn.run('oidc', 'zzz', b, null);
      idn.run('oidc', 'aaa', b, null);
      runMigrations(db);
      const names = db.prepare<[], { username: string }>('SELECT username FROM users ORDER BY id').all();
      expect(names.map((n) => n.username)).toEqual(['Sam', 'sam-oidc']);
      const rows = db
        .prepare<[], { id: number; subject: string | null; email_verified: number }>(
          'SELECT id, subject, email_verified FROM users ORDER BY id',
        )
        .all();
      expect(rows).toEqual([
        { id: a, subject: 'plex:p1', email_verified: 1 },
        { id: b, subject: 'oidc:aaa', email_verified: 0 },
      ]);
    });
  });

  describe('H2 verified email tracking', () => {
    it('persists the verified flag on users and identities', () => {
      db = openDatabase(':memory:');
      const verified = created(db, identity({ externalId: 'v', username: 'v', email: 'v@example.com' }));
      const unverified = created(
        db,
        identity({ externalId: 'u', username: 'u', email: 'u@example.com', emailVerified: false }),
        { matchByVerifiedEmail: true, autoRegister: true },
      );
      expect(getUserById(db, verified)?.emailVerified).toBe(true);
      expect(getUserById(db, unverified)?.emailVerified).toBe(false);
      const flags = db
        .prepare<[], { external_id: string; email_verified: number }>(
          'SELECT external_id, email_verified FROM user_auth_identities ORDER BY external_id',
        )
        .all();
      expect(flags).toEqual([
        { external_id: 'u', email_verified: 0 },
        { external_id: 'v', email_verified: 1 },
      ]);
    });

    it('an unverified email on an existing account is never a link target', () => {
      db = openDatabase(':memory:');
      const victim = created(
        db,
        identity({ provider: 'a-idp', externalId: 'x', username: 'x', email: 'admin@example.com', emailVerified: false }),
      );
      const other = created(db, identity({ provider: 'b-idp', externalId: 'y', username: 'y', email: 'admin@example.com' }));
      expect(other).not.toBe(victim);
    });

    it('Seerr matches by email only when the email is verified', async () => {
      const config = loadConfig({
        NODE_ENV: 'test',
        SEERR_URL: 'http://192.168.1.10:5055',
        SEERR_API_KEY: 'seerr-secret-key',
      });
      const fetchImpl = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ results: [{ id: 7, email: 'admin@example.com' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      );
      const client = createSeerrClient({ config, fetchImpl });
      const base: AuthUser = {
        id: 5,
        plexUserId: null,
        authProvider: 'oidc',
        subject: 'oidc:s',
        username: 'mallory',
        email: 'admin@example.com',
        thumb: null,
        role: 'user',
      };
      const unverified = await client.ensureAccount({ ...base, emailVerified: false });
      expect(unverified.status).not.toBe('linked');
      const verified = await client.ensureAccount({ ...base, emailVerified: true });
      expect(verified).toMatchObject({ status: 'linked', identity: { externalId: '7' } });
    });
  });

  describe('M2 linking guard', () => {
    it('never links a second identity of a provider the account already has', () => {
      db = openDatabase(':memory:');
      const owner = created(db, identity({ externalId: 'old-sub', username: 'owner', email: 'owner@example.com' }));
      const intruder = created(db, identity({ externalId: 'new-sub', username: 'intruder', email: 'owner@example.com' }));
      expect(intruder).not.toBe(owner);
      expect(
        db.prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM user_auth_identities WHERE user_id = ?').get(owner)?.n,
      ).toBe(1);
    });
  });

  describe('M5 stable subject', () => {
    it('is fixed at creation and survives a second same-provider identity', () => {
      db = openDatabase(':memory:');
      const id = created(db, identity({ externalId: 'm-2', username: 'm', email: 'm@example.com' }));
      expect(getUserById(db, id)?.subject).toBe('fake-idp:m-2');
      db.prepare(
        `INSERT INTO user_feature_denials (subject, feature_id, created_at, updated_at) VALUES ('fake-idp:m-2', 'music', 'x', 'x')`,
      ).run();
      // A lower external id attached to the same user (e.g. an admin-side link) must not move the subject.
      db.prepare(
        `INSERT INTO user_auth_identities (provider, external_id, user_id, email, created_at, updated_at)
         VALUES ('fake-idp', 'a-1', ?, NULL, 'x', 'x')`,
      ).run(id);
      expect(getUserById(db, id)?.subject).toBe('fake-idp:m-2');
      expect(
        db.prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM user_feature_denials WHERE subject = 'fake-idp:m-2'`).get()?.n,
      ).toBe(1);
    });

    it('is unique per user', () => {
      db = openDatabase(':memory:');
      created(db, identity({ externalId: 'q', username: 'q', email: null }));
      expect(() =>
        db
          ?.prepare(
            `INSERT INTO users (username, role, created_at, updated_at, auth_provider, subject) VALUES ('q2', 'user', 'x', 'x', 'fake-idp', 'fake-idp:q')`,
          )
          .run(),
      ).toThrow(/UNIQUE/);
    });
  });

  describe('M7 Plex on the shared path', () => {
    const plex = (overrides: Partial<ProviderIdentityInput> = {}): ProviderIdentityInput =>
      identity({ provider: 'plex', externalId: '4242', username: 'erin', email: 'erin@example.com', ...overrides });

    it('an OIDC-first user who later signs in with Plex lands on one account and gets plex_user_id', () => {
      db = openDatabase(':memory:');
      const oidc = created(db, identity({ provider: 'oidc', externalId: 'sub-9', username: 'erin', email: 'erin@example.com' }));
      expect(getUserById(db, oidc)?.plexUserId).toBeNull();
      const viaPlex = created(db, plex({ username: 'erin-plex' }));
      expect(viaPlex).toBe(oidc);
      const user = getUserById(db, oidc);
      expect(user?.plexUserId).toBe('4242');
      expect(user?.authProvider).toBe('oidc');
      expect(user?.subject).toBe('oidc:sub-9');
      expect(user?.username).toBe('erin');
      // Existing secondary Plex identity keeps working on the next sign-in.
      expect(created(db, plex())).toBe(oidc);
    });

    it('a plex sign-in creates a verified plex-primary account', () => {
      db = openDatabase(':memory:');
      const id = created(db, plex());
      expect(getUserById(db, id)).toMatchObject({
        authProvider: 'plex',
        plexUserId: '4242',
        subject: 'plex:4242',
        emailVerified: true,
      });
    });
  });

  describe('L3 forward-auth headers', () => {
    async function verifyAs(input: ProviderIdentityInput) {
      db = openDatabase(':memory:');
      const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
      const userId = created(db, input);
      const session = createSession(db, { userId, sessionSecret: config.sessionSecret, ttlDays: 7 });
      app = await buildApp({
        config,
        db,
        logger: false,
        startBackgroundWorkers: false,
      });
      return app.inject({
        method: 'GET',
        url: '/api/auth/verify',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
      });
    }

    it('encodes non-Latin-1 usernames instead of failing and sends Remote-Subject', async () => {
      const res = await verifyAs(identity({ externalId: 'cjk', username: '田中 😀', email: 'tanaka@example.com' }));
      expect(res.statusCode).toBe(200);
      expect(res.headers['remote-user']).toBe(`${encodeURIComponent('田中')} ${encodeURIComponent('😀')}`);
      expect(res.headers['remote-subject']).toBe('fake-idp:cjk');
      expect(res.headers['remote-email']).toBe('tanaka@example.com');
    });

    it('omits Remote-Email for an unverified email', async () => {
      const res = await verifyAs(identity({ externalId: 'u', username: 'unv', email: 'unv@example.com', emailVerified: false }));
      expect(res.statusCode).toBe(200);
      expect(res.headers['remote-email']).toBeUndefined();
      expect(res.headers['remote-user']).toBe('unv');
    });
  });
});
