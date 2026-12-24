import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { AuthCompleteResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { hasAdminUser, openDatabase, promoteFirstAdmin, resolveIdentityUser } from '../db/index.js';
import { MFA_TICKET_COOKIE_NAME } from '../routes/auth.js';
import { sealSecret } from '../security/secretBox.js';
import { base32Decode, totpAt } from '../security/totp.js';
import {
  createAdminBootstrap,
  createAuthProviderRegistry,
  type AuthProviderAdapter,
} from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const SECRET = 'bootstrap-test-session-secret-0123456789';
const BASE_ENV = { NODE_ENV: 'test', COOKIE_SECURE: 'false', SESSION_SECRET: SECRET } as const;

function fakeProvider(id: string, canGrantAdmin?: () => boolean): AuthProviderAdapter {
  return {
    id,
    label: id,
    kind: 'credentials',
    isConfigured: () => true,
    ...(canGrantAdmin ? { canGrantAdmin } : {}),
    signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
    async verifyCredentials({ username, password }) {
      if (password !== 'pw') {
        return { status: 'denied', reason: 'bad password' };
      }
      return {
        status: 'ok',
        identity: {
          provider: id,
          externalId: `${id}-${username}`,
          username,
          email: null,
          emailVerified: false,
          thumb: null,
          role: 'user',
        },
      };
    },
  };
}

function stubPlexAuth(role: 'admin' | 'user'): PlexAuthClient {
  return {
    createPin: async () => ({ pinId: 1, code: 'ABCD', authUrl: 'https://app.plex.tv/auth' }),
    checkPin: async () => ({ authToken: 'tok' }),
    getPlexUser: async () => ({ plexUserId: '501', username: 'plexie', email: null, thumb: null }),
    verifyServerAccess: async () => ({ allowed: true, role }),
    listDirectoryUsers: async () => [],
  };
}

describe('first-admin bootstrap', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function setup(options: {
    readonly env?: Record<string, string>;
    readonly providers?: readonly AuthProviderAdapter[];
    readonly plexAuth?: PlexAuthClient;
  } = {}): Promise<FastifyInstance> {
    db = openDatabase(':memory:');
    app = await buildApp({
      config: loadConfig({ ...BASE_ENV, ...options.env }),
      db,
      ...(options.plexAuth ? { plexAuth: options.plexAuth } : {}),
      authProviders: options.providers ?? [fakeProvider('fake-pw')],
      logger: false,
      startBackgroundWorkers: false,
    });
    return app;
  }

  const signIn = (server: FastifyInstance, provider: string, username: string): Promise<LightMyRequestResponse> =>
    server.inject({
      method: 'POST',
      url: `/api/auth/${provider}/credentials`,
      payload: { username, password: 'pw' },
    });

  async function roleAfterSignIn(server: FastifyInstance, provider: string, username: string): Promise<string> {
    const res = await signIn(server, provider, username);
    const body = AuthCompleteResponseSchema.parse(res.json());
    if (body.status !== 'authenticated') throw new Error(`expected a session, got ${body.status}`);
    return body.user.role;
  }

  const roleOf = (username: string): string | undefined =>
    (db.prepare('SELECT role FROM users WHERE username = ?').get(username) as { role: string } | undefined)?.role;
  const stickyOf = (username: string): number | undefined =>
    (db.prepare('SELECT admin_bootstrap AS b FROM users WHERE username = ?').get(username) as { b: number } | undefined)?.b;

  it('makes the first sign-in admin and sticky, then later users stay users', async () => {
    const server = await setup();
    expect(await roleAfterSignIn(server, 'fake-pw', 'first')).toBe('admin');
    expect(stickyOf('first')).toBe(1);
    expect(await roleAfterSignIn(server, 'fake-pw', 'second')).toBe('user');
    expect(stickyOf('second')).toBe(0);
    // Signing in again (the provider still reports role "user") keeps the bootstrap admin.
    expect(await roleAfterSignIn(server, 'fake-pw', 'first')).toBe('admin');
    expect(roleOf('first')).toBe('admin');
  });

  it('stays inactive when a provider can grant admin (OIDC admin groups)', async () => {
    const server = await setup({
      env: {
        OIDC_ISSUER: 'https://idp.example.com',
        OIDC_CLIENT_ID: 'cid',
        OIDC_CLIENT_SECRET: 'csecret',
        OIDC_ADMIN_GROUPS: 'homelobby-admins',
      },
    });
    expect(await roleAfterSignIn(server, 'fake-pw', 'member')).toBe('user');
    expect(hasAdminUser(db)).toBe(false);
  });

  it('is active for OIDC configured without admin groups', async () => {
    const server = await setup({
      env: { OIDC_ISSUER: 'https://idp.example.com', OIDC_CLIENT_ID: 'cid', OIDC_CLIENT_SECRET: 'csecret' },
    });
    expect(await roleAfterSignIn(server, 'fake-pw', 'first')).toBe('admin');
  });

  it('stays inactive when Plex is configured (a member does not become admin)', async () => {
    const server = await setup({
      env: { PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token' },
      plexAuth: stubPlexAuth('admin'),
    });
    expect(await roleAfterSignIn(server, 'fake-pw', 'member')).toBe('user');
    expect(hasAdminUser(db)).toBe(false);
  });

  it('still lets the Plex owner become admin through the provider', async () => {
    const server = await setup({
      env: { PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token' },
      plexAuth: stubPlexAuth('admin'),
    });
    const start = await server.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    expect(start.statusCode).toBe(200);
    const poll = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      headers: { cookie: start.cookies.map((c) => `${c.name}=${c.value}`).join('; ') },
      payload: { pinId: 1 },
    });
    expect(poll.statusCode).toBe(200);
    expect(roleOf('plexie')).toBe('admin');
    expect(stickyOf('plexie')).toBe(0);
  });

  it('stays inactive when Jellyfin is configured', async () => {
    const server = await setup({
      env: { JELLYFIN_URL: 'http://192.168.1.20:8096', JELLYFIN_API_KEY: 'k' },
    });
    expect(await roleAfterSignIn(server, 'fake-pw', 'member')).toBe('user');
    expect(hasAdminUser(db)).toBe(false);
  });

  it('stays inactive when Emby is configured', async () => {
    const server = await setup({
      env: { EMBY_URL: 'http://192.168.1.21:8096', EMBY_API_KEY: 'k' },
    });
    expect(await roleAfterSignIn(server, 'fake-pw', 'member')).toBe('user');
    expect(hasAdminUser(db)).toBe(false);
  });

  it('stays inactive when an admin already exists', async () => {
    const server = await setup();
    db.prepare(
      "INSERT INTO users (username, role, created_at, updated_at, auth_provider) VALUES ('boss', 'admin', 'x', 'x', 'fake-pw')",
    ).run();
    expect(await roleAfterSignIn(server, 'fake-pw', 'newcomer')).toBe('user');
    expect(stickyOf('newcomer')).toBe(0);
  });

  it('registers a fake second provider that can grant admin and switches bootstrap off', async () => {
    const server = await setup({
      providers: [fakeProvider('fake-pw'), fakeProvider('fake-granting', () => true)],
    });
    expect(await roleAfterSignIn(server, 'fake-pw', 'member')).toBe('user');
    expect(hasAdminUser(db)).toBe(false);
  });

  it('promotes exactly one of two racing first sign-ins', () => {
    db = openDatabase(':memory:');
    const ids = ['a', 'b'].map((name) => {
      const r = resolveIdentityUser(
        db,
        { provider: 'fake-pw', externalId: name, username: name, email: null, emailVerified: false, thumb: null, role: 'user' },
        { matchByVerifiedEmail: false, autoRegister: true },
      );
      if (r.status !== 'ok') throw new Error('not created');
      return r.userId;
    });
    const [a, b] = ids as [number, number];
    expect(promoteFirstAdmin(db, a)).toBe(true);
    expect(promoteFirstAdmin(db, b)).toBe(false);
    const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as { n: number };
    expect(admins.n).toBe(1);
  });

  it('does not promote a user who stops at the authenticator step until the code verifies', async () => {
    const server = await setup();
    const pre = resolveIdentityUser(
      db,
      { provider: 'fake-pw', externalId: 'fake-pw-mfauser', username: 'mfauser', email: null, emailVerified: false, thumb: null, role: 'user' },
      { matchByVerifiedEmail: false, autoRegister: true },
    );
    if (pre.status !== 'ok') throw new Error('not created');
    const secret = base32Decode('JBSWY3DPEHPK3PXP');
    if (!secret) throw new Error('bad secret');
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO user_totp (user_id, secret_enc, enabled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(pre.userId, sealSecret('JBSWY3DPEHPK3PXP', SECRET, 'totp-secret'), now, now, now);

    const first = await signIn(server, 'fake-pw', 'mfauser');
    expect(AuthCompleteResponseSchema.parse(first.json())).toEqual({ status: 'mfa_required' });
    expect(roleOf('mfauser')).toBe('user');
    expect(hasAdminUser(db)).toBe(false);

    const ticket = first.cookies.find((c) => c.name === MFA_TICKET_COOKIE_NAME)?.value ?? '';
    const wrong = await server.inject({
      method: 'POST',
      url: '/api/auth/mfa/verify',
      headers: { cookie: `${MFA_TICKET_COOKIE_NAME}=${ticket}` },
      payload: { code: '000000' },
    });
    expect(wrong.statusCode).toBeGreaterThanOrEqual(400);
    expect(roleOf('mfauser')).toBe('user');

    const ok = await server.inject({
      method: 'POST',
      url: '/api/auth/mfa/verify',
      headers: { cookie: `${MFA_TICKET_COOKIE_NAME}=${ticket}` },
      payload: { code: totpAt(secret, Date.now()) },
    });
    expect(ok.statusCode).toBe(200);
    expect(roleOf('mfauser')).toBe('admin');
    expect(stickyOf('mfauser')).toBe(1);
  });

  describe('logging', () => {
    it('warns while open, hints when a provider grants admin, and throttles repeats', () => {
      db = openDatabase(':memory:');
      const logger = { info: vi.fn(), warn: vi.fn() };
      let at = 1_000_000;
      const open = createAdminBootstrap({
        db,
        registry: createAuthProviderRegistry([fakeProvider('fake-pw')]),
        logger,
        now: () => at,
      });
      open.logStatus({ force: true });
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(logger.warn.mock.calls[0])).toContain('the next person to sign in becomes the admin');
      open.logStatus();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      at += 10 * 60 * 1000 + 1;
      open.logStatus();
      expect(logger.warn).toHaveBeenCalledTimes(2);

      const hinted = createAdminBootstrap({
        db,
        registry: createAuthProviderRegistry([fakeProvider('fake-granting', () => true)]),
        logger,
      });
      hinted.logStatus({ force: true });
      expect(logger.warn).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(logger.info.mock.calls[0])).toContain('OIDC admin groups');
    });

    it('logs an audit line when bootstrap promotes someone', async () => {
      db = openDatabase(':memory:');
      const logger = { info: vi.fn(), warn: vi.fn() };
      const bootstrap = createAdminBootstrap({
        db,
        registry: createAuthProviderRegistry([fakeProvider('fake-pw')]),
        logger,
      });
      const r = resolveIdentityUser(
        db,
        { provider: 'fake-pw', externalId: 'x', username: 'x', email: null, emailVerified: false, thumb: null, role: 'user' },
        { matchByVerifiedEmail: false, autoRegister: true },
      );
      if (r.status !== 'ok') throw new Error('not created');
      const user = { id: r.userId, username: 'x', role: 'user' } as Parameters<typeof bootstrap.promoteIfFirst>[0];
      bootstrap.promoteIfFirst(user, 'fake-pw');
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'admin_bootstrap', userId: r.userId, provider: 'fake-pw' }),
        expect.any(String),
      );
    });
  });
});
