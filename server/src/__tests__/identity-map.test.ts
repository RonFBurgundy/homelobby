import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/seerr.js';
import type { AccountLinker } from '../providers/types.js';
import { PLEX_PIN_COOKIE_NAME } from '../routes/auth.js';
import { createAccountLinking } from '../services/accountLinking.js';
import type { PlexAuthClient } from '../services/plexAuth.js';
import {
  getIdentity,
  listIdentities,
  resolveUser,
  upsertIdentity,
} from '../services/identity/index.js';

let db: Database.Database;

function makeUser(name: string, plexId: string): AuthUser {
  return upsertUser(db, {
    plexUserId: plexId,
    username: name,
    email: `${name}@example.com`,
    thumb: null,
    role: 'user',
  });
}

afterEach(() => {
  db?.close();
});

describe('identity store', () => {
  it('upserts and replaces the same user+integration row', () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '1');
    upsertIdentity(db, { userId: alice.id, integration: 'seerr', externalId: '7', username: 'Al' });
    upsertIdentity(db, { userId: alice.id, integration: 'seerr', externalId: '8', email: 'a@x.io' });
    const rows = listIdentities(db, alice.id);
    expect(rows).toHaveLength(1);
    expect(getIdentity(db, alice.id, 'seerr')).toMatchObject({
      externalId: '8',
      username: null,
      email: 'a@x.io',
    });
    expect(getIdentity(db, alice.id, 'nope')).toBeNull();
  });

  it('moves an external id to a different user and logs at info', () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '1');
    const bob = makeUser('bob', '2');
    const info = vi.fn();
    upsertIdentity(db, { userId: alice.id, integration: 'seerr', externalId: '7' });
    upsertIdentity(db, { userId: bob.id, integration: 'seerr', externalId: '7' }, { info });
    expect(getIdentity(db, alice.id, 'seerr')).toBeNull();
    expect(resolveUser(db, 'seerr', { externalId: '7' })).toBe(bob.id);
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('enforces both unique constraints at the schema level', () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '1');
    const bob = makeUser('bob', '2');
    const insert = db.prepare(
      `INSERT INTO external_identities (user_id, integration, external_id, updated_at)
       VALUES (?, ?, ?, 'now')`,
    );
    insert.run(alice.id, 'seerr', '7');
    expect(() => insert.run(bob.id, 'seerr', '7')).toThrow(/UNIQUE/);
    expect(() => insert.run(alice.id, 'seerr', '9')).toThrow(/UNIQUE/);
  });

  it('cascades on user delete', () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '1');
    upsertIdentity(db, { userId: alice.id, integration: 'seerr', externalId: '7' });
    db.prepare('DELETE FROM users WHERE id = ?').run(alice.id);
    expect(resolveUser(db, 'seerr', { externalId: '7' })).toBeNull();
  });
});

describe('resolveUser', () => {
  it('prefers externalId, then username, then email, case-insensitively', () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '1');
    const bob = makeUser('bob', '2');
    upsertIdentity(db, {
      userId: alice.id,
      integration: 'seerr',
      externalId: '7',
      username: 'Alice',
      email: 'Alice@Example.com',
    });
    upsertIdentity(db, { userId: bob.id, integration: 'seerr', externalId: '8', username: 'bob' });
    expect(resolveUser(db, 'seerr', { externalId: '8', username: 'alice' })).toBe(bob.id);
    expect(resolveUser(db, 'seerr', { externalId: 'zzz', username: 'ALICE' })).toBe(alice.id);
    expect(resolveUser(db, 'seerr', { username: 'nobody', email: 'alice@example.COM' })).toBe(
      alice.id,
    );
    expect(resolveUser(db, 'seerr', { username: 'alice' })).toBe(alice.id);
    expect(resolveUser(db, 'other', { username: 'alice' })).toBeNull();
    expect(resolveUser(db, 'seerr', {})).toBeNull();
  });

  it('returns null and debug-logs on an ambiguous username or email', () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '1');
    const bob = makeUser('bob', '2');
    upsertIdentity(db, {
      userId: alice.id,
      integration: 'seerr',
      externalId: '7',
      username: 'sam',
      email: 'sam@x.io',
    });
    upsertIdentity(db, {
      userId: bob.id,
      integration: 'seerr',
      externalId: '8',
      username: 'SAM',
      email: 'SAM@x.io',
    });
    const debug = vi.fn();
    const info = vi.fn();
    expect(resolveUser(db, 'seerr', { username: 'sam' }, { info, debug })).toBeNull();
    expect(resolveUser(db, 'seerr', { email: 'sam@x.io' }, { info, debug })).toBeNull();
    expect(debug).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(debug.mock.calls)).not.toContain('x.io');
  });
});

describe('account linking persistence', () => {
  const logger = () => ({ warn: vi.fn(), info: vi.fn() });

  it('persists the Seerr identity returned by a real linker', async () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '55501');
    const config = loadConfig({
      NODE_ENV: 'test',
      SEERR_URL: 'http://seerr.local:5055',
      SEERR_API_KEY: 'k',
    });
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            results: [{ id: 7, plexId: '55501', plexUsername: 'Alice', email: 'a@seerr.io' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const seerr = createSeerrClient({ config, fetchImpl });
    const linking = createAccountLinking({
      linkers: [{ service: 'seerr', ensureAccount: (u) => seerr.ensureAccount(u) }],
      logger: logger(),
      db,
    });
    await linking.ensureAll(alice);
    expect(getIdentity(db, alice.id, 'seerr')).toMatchObject({
      externalId: '7',
      username: 'Alice',
      email: 'a@seerr.io',
    });
    expect(resolveUser(db, 'seerr', { externalId: '7' })).toBe(alice.id);
  });

  it('persists a fake linker identity with no core edits, and skips failed results', async () => {
    db = openDatabase(':memory:');
    const alice = makeUser('alice', '1');
    const bob = makeUser('bob', '2');
    const fakeflix: AccountLinker = {
      service: 'fakeflix',
      ensureAccount: async (user) =>
        user.id === alice.id
          ? { service: 'fakeflix', status: 'linked', identity: { externalId: 'ff-1', username: 'a' } }
          : { service: 'fakeflix', status: 'failed', identity: { externalId: 'ff-2' } },
    };
    const linking = createAccountLinking({ linkers: [fakeflix], logger: logger(), db });
    await linking.ensureAll(alice);
    await linking.ensureAll(bob);
    expect(resolveUser(db, 'fakeflix', { externalId: 'ff-1' })).toBe(alice.id);
    expect(resolveUser(db, 'fakeflix', { externalId: 'ff-2' })).toBeNull();
  });
});

describe('sign-in', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('records the plex identity', async () => {
    db = openDatabase(':memory:');
    const plexAuth: PlexAuthClient = {
      createPin: async () => ({ pinId: 777, code: 'WXYZ', authUrl: 'https://app.plex.tv/x' }),
      checkPin: async () => ({ authToken: 'tok' }),
      getPlexUser: async () => ({
        plexUserId: '1001',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
      }),
      verifyServerAccess: async () => ({ allowed: true, role: 'admin' }),
      listDirectoryUsers: async () => [],
    };
    app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token' }),
      db,
      plexAuth,
      logger: false,
    });
    const pin = await app.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    const pinCookie = pin.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
    const poll = await app.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId: 777 },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });
    expect(poll.statusCode).toBe(200);
    const userId = resolveUser(db, 'plex', { externalId: '1001' });
    expect(userId).not.toBeNull();
    expect(getIdentity(db, userId as number, 'plex')).toMatchObject({ username: 'alice' });
  });
});

describe('resolveUser ignores fallback-sourced rows for username and email', () => {
  it('only externalId resolves a fallback identity', () => {
    const db = openDatabase(':memory:');
    const u = upsertUser(db, { plexUserId: '1', username: 'u1', email: null, thumb: null, role: 'user' });
    upsertIdentity(db, {
      userId: u.id,
      integration: 'seerr',
      externalId: '5',
      username: 'Carol',
      email: 'c@example.com',
      source: 'fallback',
    });
    expect(resolveUser(db, 'seerr', { username: 'carol' })).toBeNull();
    expect(resolveUser(db, 'seerr', { email: 'c@example.com' })).toBeNull();
    expect(resolveUser(db, 'seerr', { externalId: '5' })).toBe(u.id);
    upsertIdentity(db, { userId: u.id, integration: 'seerr', externalId: '5', username: 'Carol' });
    expect(resolveUser(db, 'seerr', { username: 'carol' })).toBe(u.id);
    db.close();
  });
});
