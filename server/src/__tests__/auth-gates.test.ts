import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BetterSqlite3 from 'better-sqlite3';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { AdminUserDirectoryResponseSchema, AuthCompleteResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import {
  openDatabase,
  runMigrations,
  runMigrationsUpTo,
  upsertUser,
  type IdentitySignInPolicy,
} from '../db/index.js';
import { createService } from '../db/services.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createUntrustedProxyWarner } from '../security/proxyWarning.js';
import { createFailureLimiter } from '../security/failureLimiter.js';
import { checkSealedSecrets } from '../security/secretHealth.js';
import { sealSecret } from '../security/secretBox.js';
import { writeSetting } from '../db/appSettings.js';
import { GENERAL_SETTINGS_KEY } from '../services/generalSettingsKey.js';
import { AUTH_PENDING_COOKIE_NAME } from '../routes/auth.js';
import type { AuthIdentity, AuthProviderAdapter } from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const POLICY: IdentitySignInPolicy = { matchByVerifiedEmail: false, autoRegister: true };
const SECRET = 'test-session-secret-0123456789abcdef';

function ident(provider: string, externalId: string, username: string): AuthIdentity {
  return { provider, externalId, username, email: null, emailVerified: false, thumb: null, role: 'user' };
}

const calls = { upstream: 0 };

function credentialsProvider(id: string): AuthProviderAdapter {
  return {
    id,
    label: id,
    kind: 'credentials',
    isConfigured: () => true,
    signInPolicy: () => POLICY,
    async verifyCredentials({ username, password }) {
      calls.upstream += 1;
      if (password !== 'pw') return { status: 'denied', reason: 'bad' };
      return { status: 'ok', identity: ident(id, `${id}-${username}`, username) };
    },
  };
}

/** A redirect provider whose completion is scripted: used to prove a denial is consumed immediately. */
function deniedRedirectProvider(): AuthProviderAdapter {
  return {
    id: 'fake-redir',
    label: 'Fake redirect',
    kind: 'redirect',
    isConfigured: () => true,
    signInPolicy: () => POLICY,
    async start() {
      return { clientRef: 'ref-1', authUrl: 'https://idp.example/auth', secret: 's' };
    },
    async complete() {
      return { status: 'denied', reason: 'Not allowed here' };
    },
  };
}

function stubPlex(): PlexAuthClient {
  return {
    createPin: async () => ({ pinId: 55, code: 'ABCD', authUrl: 'https://app.plex.tv/auth#?code=ABCD' }),
    checkPin: async () => ({ authToken: 'user-token' }),
    getPlexUser: async () => ({ plexUserId: '1001', username: 'plexer', email: null, thumb: null }),
    verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
    listDirectoryUsers: async () => [],
  };
}

describe('sign-in gates', () => {
  let app: FastifyInstance;
  let db: Database.Database;

  beforeEach(async () => {
    calls.upstream = 0;
    db = openDatabase(':memory:');
    app = await buildApp({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SESSION_SECRET: SECRET,
        PLEX_SERVER_URL: 'http://plex.local:32400',
        PLEX_SERVER_TOKEN: 'server-token',
      }),
      db,
      plexAuth: stubPlex(),
      authProviders: [credentialsProvider('fake-jf'), deniedRedirectProvider()],
      extraUserDirectoryAdapters: [
        {
          source: 'fake-jf',
          listUsers: async () => [
            { externalId: 'fake-jf-ann', username: 'ann', email: null, thumb: null, source: 'fake-jf' },
            { externalId: 'nobody', username: 'nobody', email: null, thumb: null, source: 'fake-jf' },
          ],
        },
      ],
      logger: false,
      startBackgroundWorkers: false,
    });
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  const signIn = (provider: string, username: string, password = 'pw'): Promise<LightMyRequestResponse> =>
    app.inject({ method: 'POST', url: `/api/auth/${provider}/credentials`, payload: { username, password } });

  async function sessionFor(provider: string, username: string): Promise<string> {
    const res = await signIn(provider, username);
    expect(AuthCompleteResponseSchema.parse(res.json()).status).toBe('authenticated');
    return `${SESSION_COOKIE_NAME}=${res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)?.value ?? ''}`;
  }

  function adminCookie(name = 'root'): string {
    const user = upsertUser(db, { plexUserId: `admin-${name}`, username: name, email: null, thumb: null, role: 'admin' });
    const session = createSession(db, { userId: user.id, ttlDays: 7, sessionSecret: SECRET });
    return `${SESSION_COOKIE_NAME}=${session.rawToken}`;
  }

  describe('per-account throttle (M4)', () => {
    it('blocks an account after 10 failures even from other addresses, and a different account is unaffected', async () => {
      for (let i = 0; i < 10; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/fake-jf/credentials',
          remoteAddress: `10.0.0.${i + 1}`,
          payload: { username: 'Victim', password: 'wrong' },
        });
        expect(res.statusCode).toBe(401);
      }
      const upstreamBefore = calls.upstream;
      const blocked = await app.inject({
        method: 'POST',
        url: '/api/auth/fake-jf/credentials',
        remoteAddress: '10.0.0.99',
        payload: { username: ' victim ', password: 'pw' },
      });
      expect(blocked.statusCode).toBe(429);
      expect(calls.upstream).toBe(upstreamBefore);
      expect(JSON.stringify(blocked.json())).not.toContain('victim');

      expect((await signIn('fake-jf', 'someone-else')).statusCode).toBe(200);
    });

    it('a success clears the account counter', async () => {
      for (let i = 0; i < 5; i += 1) {
        await app.inject({
          method: 'POST',
          url: '/api/auth/fake-jf/credentials',
          remoteAddress: `10.1.0.${i + 1}`,
          payload: { username: 'dana', password: 'wrong' },
        });
      }
      expect((await signIn('fake-jf', 'dana')).statusCode).toBe(200);
      for (let i = 0; i < 6; i += 1) {
        await app.inject({
          method: 'POST',
          url: '/api/auth/fake-jf/credentials',
          remoteAddress: `10.2.0.${i + 1}`,
          payload: { username: 'dana', password: 'wrong' },
        });
      }
      expect((await signIn('fake-jf', 'dana')).statusCode).toBe(200);
    });

    it('the limiter slides, forgets expired failures and stays bounded', () => {
      let now = 0;
      const limiter = createFailureLimiter({ maxFailures: 2, windowMs: 1000, maxKeys: 2, now: () => now });
      limiter.recordFailure('a');
      limiter.recordFailure('a');
      expect(limiter.isBlocked('a')).toBe(true);
      now = 1001;
      expect(limiter.isBlocked('a')).toBe(false);
      limiter.recordFailure('b');
      limiter.recordFailure('c');
      limiter.recordFailure('d');
      limiter.recordFailure('d');
      expect(limiter.isBlocked('d')).toBe(true);
      limiter.recordFailure('b');
      limiter.recordFailure('b');
      expect(limiter.isBlocked('b')).toBe(true);
      limiter.reset('b');
      expect(limiter.isBlocked('b')).toBe(false);
    });
  });

  describe('X-Forwarded-For without TRUST_PROXY (M4)', () => {
    it('warns once, only when the proxy is not trusted', () => {
      const warn = vi.fn();
      const check = createUntrustedProxyWarner(false, { warn });
      check({});
      check({ 'x-forwarded-for': '1.2.3.4' });
      check({ 'x-forwarded-for': '1.2.3.4' });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls[0])).toContain('TRUST_PROXY');

      const trusted = vi.fn();
      createUntrustedProxyWarner('loopback', { warn: trusted })({ 'x-forwarded-for': '1.2.3.4' });
      expect(trusted).not.toHaveBeenCalled();
    });
  });

  describe('forward-auth (M6)', () => {
    it('holds an admin who still owes an authenticator, and redirects in redirect mode', async () => {
      const cookie = adminCookie();
      expect((await app.inject({ method: 'GET', url: '/api/auth/verify', headers: { cookie } })).statusCode).toBe(200);

      writeSetting(db, GENERAL_SETTINGS_KEY, { requireAdminMfa: true });
      const held = await app.inject({ method: 'GET', url: '/api/auth/verify', headers: { cookie } });
      expect(held.statusCode).toBe(403);
      expect(held.headers['remote-role']).toBeUndefined();
      expect(held.json()).toMatchObject({ code: 'mfa_setup_required' });

      const redirected = await app.inject({ method: 'GET', url: '/api/auth/verify?redirect=1', headers: { cookie } });
      expect(redirected.statusCode).toBe(302);
      expect(redirected.headers.location).toMatch(/^https?:\/\/[^/]+\/$/);

      // Regular users are not affected by the admin policy.
      const userCookie = await sessionFor('fake-jf', 'ann');
      expect((await app.inject({ method: 'GET', url: '/api/auth/verify', headers: { cookie: userCookie } })).statusCode).toBe(200);
    });

    it('allowlists by provider subject: a Jellyfin-style user is allowed or denied', async () => {
      createService(db, {
        slug: 'wiki',
        name: 'Wiki',
        description: '',
        category: 'media',
        launchUrl: 'https://wiki.example.com',
        healthProbeUrl: null,
        icon: 'globe',
        visibility: 'allowlist',
        allowedSubjects: ['fake-jf:fake-jf-ann'],
        sortOrder: 1,
        enabled: true,
      });
      const ann = await sessionFor('fake-jf', 'ann');
      const bob = await sessionFor('fake-jf', 'bob');
      const allowed = await app.inject({ method: 'GET', url: '/api/auth/verify?service=wiki', headers: { cookie: ann } });
      expect(allowed.statusCode).toBe(200);
      const denied = await app.inject({ method: 'GET', url: '/api/auth/verify?service=wiki', headers: { cookie: bob } });
      expect(denied.statusCode).toBe(403);
      // A bare Plex id (the old format) no longer grants anything.
      const plexUser = upsertUser(db, { plexUserId: 'fake-jf-bob', username: 'imposter', email: null, thumb: null, role: 'user' });
      const imposter = createSession(db, { userId: plexUser.id, ttlDays: 7, sessionSecret: SECRET });
      const res = await app.inject({
        method: 'GET',
        url: '/api/auth/verify?service=wiki',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${imposter.rawToken}` },
      });
      expect(res.statusCode).toBe(403);
    });

    it('service routes only accept provider-qualified subjects', async () => {
      const cookie = adminCookie('svc');
      const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
      const csrf = (me.json() as { csrfToken: string }).csrfToken;
      const body = {
        slug: 'notes',
        name: 'Notes',
        category: 'media',
        launchUrl: 'https://notes.example.com',
        visibility: 'allowlist',
      };
      const bad = await app.inject({
        method: 'POST',
        url: '/api/admin/services',
        headers: { cookie, 'x-csrf-token': csrf },
        payload: { ...body, allowedSubjects: ['12345'] },
      });
      expect(bad.statusCode).toBe(400);
      const good = await app.inject({
        method: 'POST',
        url: '/api/admin/services',
        headers: { cookie, 'x-csrf-token': csrf },
        payload: { ...body, allowedSubjects: ['oidc:abc:sub-1', 'plex:1001'] },
      });
      expect(good.statusCode).toBe(201);
      expect(good.json()).toMatchObject({ service: { allowedSubjects: ['oidc:abc:sub-1', 'plex:1001'] } });
    });
  });

  describe('migration 46 (M6b)', () => {
    it('backfills plex:<id> subjects from the legacy column and tolerates bad JSON', () => {
      const fresh = new BetterSqlite3(':memory:');
      try {
        runMigrationsUpTo(fresh, 45);
        const now = new Date().toISOString();
        const insert = fresh.prepare(
          `INSERT INTO services (slug, name, category, categories, launch_url, visibility, allowed_plex_user_ids, created_at, updated_at)
           VALUES (?, ?, 'media', '["media"]', 'https://x.example.com', 'allowlist', ?, ?, ?)`,
        );
        insert.run('a', 'A', '["1001"," 1002 ","1001",""]', now, now);
        insert.run('b', 'B', 'not json', now, now);
        insert.run('c', 'C', '[]', now, now);
        runMigrations(fresh);
        const rows = fresh.prepare('SELECT slug, allowed_subjects FROM services ORDER BY slug').all() as {
          slug: string;
          allowed_subjects: string;
        }[];
        expect(rows).toEqual([
          { slug: 'a', allowed_subjects: '["plex:1001","plex:1002"]' },
          { slug: 'b', allowed_subjects: '[]' },
          { slug: 'c', allowed_subjects: '[]' },
        ]);
      } finally {
        fresh.close();
      }
    });
  });

  describe('denied redirect sign-in (L1)', () => {
    it('answers the denial once and then an invalid-session error, never an endless pending', async () => {
      const start = await app.inject({ method: 'POST', url: '/api/auth/fake-redir/start' });
      expect(start.statusCode).toBe(200);
      const pending = start.cookies.find((c) => c.name.startsWith(AUTH_PENDING_COOKIE_NAME));
      const nonce = pending?.value ?? '';
      const cookieName = pending?.name ?? '';
      expect(cookieName).not.toBe('');
      const complete = (): Promise<LightMyRequestResponse> =>
        app.inject({
          method: 'POST',
          url: '/api/auth/fake-redir/complete',
          headers: { cookie: `${cookieName}=${nonce}` },
          payload: { clientRef: 'ref-1' },
        });
      const first = await complete();
      expect(first.statusCode).toBe(403);
      expect(first.json()).toEqual({ error: 'Not allowed here' });
      const second = await complete();
      expect(second.statusCode).toBe(400);
    });
  });

  describe('user directory (follow-up)', () => {
    it('marks Jellyfin-style users as signed in by subject, not only Plex ids', async () => {
      await sessionFor('fake-jf', 'ann');
      const cookie = adminCookie('dir');
      const res = await app.inject({ method: 'GET', url: '/api/admin/users/directory', headers: { cookie } });
      expect(res.statusCode).toBe(200);
      const users = AdminUserDirectoryResponseSchema.parse(res.json()).users;
      expect(users.find((u) => u.externalId === 'fake-jf-ann')).toMatchObject({ signedIn: true, role: 'user' });
      expect(users.find((u) => u.externalId === 'nobody')).toMatchObject({ signedIn: false, role: null });
    });
  });

  describe('sealed secret health (M3)', () => {
    it('stays quiet when secrets open and warns once, without values, when the key changed', () => {
      const warn = vi.fn();
      const logger = { warn };
      expect(checkSealedSecrets(db, SECRET, logger).unreadable).toEqual([]);

      const user = upsertUser(db, { plexUserId: 'tt', username: 'tt', email: null, thumb: null, role: 'user' });
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO user_totp (user_id, secret_enc, enabled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ).run(user.id, sealSecret('JBSWY3DPEHPK3PXP', SECRET, 'totp-secret'), now, now, now);
      db.prepare(
        "INSERT INTO auth_provider_settings (provider_id, enabled, config, secret, updated_at) VALUES ('oidc', 1, '{}', ?, ?)",
      ).run(sealSecret('client-secret-value', SECRET, 'auth-provider:oidc'), now);

      expect(checkSealedSecrets(db, SECRET, logger).unreadable).toEqual([]);
      expect(warn).not.toHaveBeenCalled();

      const report = checkSealedSecrets(db, 'a-different-session-secret-0123456789', logger);
      expect(report.unreadable).toEqual(['authenticator', 'oidc']);
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(warn.mock.calls[0]);
      expect(logged).toContain('SESSION_SECRET');
      expect(logged).toContain('Settings > Users');
      expect(logged).not.toContain('client-secret-value');
      expect(logged).not.toContain('JBSWY3DPEHPK3PXP');
    });

    it('warns about an unopenable sealed webhook row and ignores legacy plain https rows', () => {
      const user = upsertUser(db, { plexUserId: 'wh', username: 'wh', email: null, thumb: null, role: 'user' });
      const now = new Date().toISOString();
      const insert = db.prepare(
        "INSERT INTO user_webhooks (user_id, label, format, url, created_at) VALUES (?, 'hook', 'json', ?, ?)",
      );
      insert.run(user.id, 'https://legacy.example/hook', now);
      const warn = vi.fn();
      expect(checkSealedSecrets(db, SECRET, { warn }).unreadable).toEqual([]);

      insert.run(user.id, sealSecret('https://hooks.example/abc', SECRET, 'user-webhook-url'), now);
      expect(checkSealedSecrets(db, SECRET, { warn }).unreadable).toEqual([]);

      const report = checkSealedSecrets(db, 'a-different-session-secret-0123456789', { warn });
      expect(report.unreadable).toEqual(['webhooks']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls[0])).not.toContain('hooks.example');
    });

    it('warns about an unopenable sealed plex_user_tokens row', () => {
      const user = upsertUser(db, { plexUserId: 'px', username: 'px', email: null, thumb: null, role: 'user' });
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO plex_user_tokens (user_id, plex_user_id, sealed_token, updated_at) VALUES (?, ?, ?, ?)',
      ).run(user.id, 'px', sealSecret('plex-user-token-secret', SECRET, 'plex-user-token'), now);

      const warn = vi.fn();
      expect(checkSealedSecrets(db, SECRET, { warn }).unreadable).toEqual([]);
      expect(warn).not.toHaveBeenCalled();

      const report = checkSealedSecrets(db, 'a-different-session-secret-0123456789', { warn });
      expect(report.unreadable).toEqual(['plex_user_tokens']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls[0])).not.toContain('plex-user-token-secret');
    });
  });
});
