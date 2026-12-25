import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { PLEX_PIN_COOKIE_NAME } from '../routes/auth.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { AuthProviderAdapter } from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const PLEX_ENV = {
  NODE_ENV: 'test',
  COOKIE_SECURE: 'false',
  PLEX_SERVER_URL: 'http://plex.local:32400',
  PLEX_SERVER_TOKEN: 'server-token',
} as const;

const plexAuth: PlexAuthClient = {
  createPin: async () => ({ pinId: 7, code: 'CODE', authUrl: 'https://app.plex.tv/auth#?code=CODE' }),
  checkPin: async () => ({ authToken: 'tok' }),
  getPlexUser: async () => ({ plexUserId: '4242', username: 'dana-plex', email: 'dana@example.com', thumb: null }),
  verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
  listDirectoryUsers: async () => [],
};

function credentialsProvider(id: string, onSignIn?: AuthProviderAdapter['onSignIn']): AuthProviderAdapter {
  return {
    id,
    label: id,
    kind: 'credentials',
    isConfigured: () => true,
    signInPolicy: () => ({ matchByVerifiedEmail: true, autoRegister: true }),
    ...(onSignIn ? { onSignIn } : {}),
    async verifyCredentials() {
      return {
        status: 'ok',
        identity: {
          provider: id,
          externalId: `${id}-dana`,
          username: 'dana',
          email: 'dana@example.com',
          emailVerified: true,
          thumb: null,
          role: 'user',
        },
      };
    },
  };
}

describe('audit wiring fixes', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
  });

  function plexIdentityRows(): unknown[] {
    return (db as Database.Database)
      .prepare("SELECT external_id FROM external_identities WHERE integration = 'plex'")
      .all();
  }

  async function plexSignIn(server: FastifyInstance): Promise<number> {
    const pin = await server.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    const cookie = pin.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
    const res = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId: 7 },
      cookies: { [PLEX_PIN_COOKIE_NAME]: cookie },
    });
    return res.statusCode;
  }

  describe('sign-in hook is chosen by the provider used for this sign-in', () => {
    it('writes the Plex identity when a user created by another provider signs in with Plex', async () => {
      db = openDatabase(':memory:');
      app = await buildApp({
        config: loadConfig({ ...PLEX_ENV }),
        db,
        plexAuth,
        authProviders: [credentialsProvider('fake-idp')],
        logger: false,
        startBackgroundWorkers: false,
      });
      const first = await app.inject({
        method: 'POST',
        url: '/api/auth/fake-idp/credentials',
        payload: { username: 'dana', password: 'pw' },
      });
      expect(first.statusCode).toBe(200);
      expect(plexIdentityRows()).toEqual([]);

      expect(await plexSignIn(app)).toBe(200);
      expect(plexIdentityRows()).toEqual([{ external_id: '4242' }]);
    });

    it('does not run the Plex hook when a Plex-primary user signs in through another provider', async () => {
      db = openDatabase(':memory:');
      upsertUser(db, { plexUserId: '4242', username: 'dana-plex', email: 'dana@example.com', thumb: null, role: 'user' });
      const otherHook = vi.fn();
      app = await buildApp({
        config: loadConfig({ ...PLEX_ENV }),
        db,
        plexAuth,
        authProviders: [credentialsProvider('fake-idp', otherHook)],
        logger: false,
        startBackgroundWorkers: false,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/fake-idp/credentials',
        payload: { username: 'dana', password: 'pw' },
      });
      expect(res.statusCode).toBe(200);
      expect(otherHook).toHaveBeenCalledTimes(1);
      expect(plexIdentityRows()).toEqual([]);
    });
  });

  describe('Seerr issue routes follow the active media backend', () => {
    it('answer 404 when Seerr is not configured, for legacy and threaded routes', async () => {
      db = openDatabase(':memory:');
      const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
      app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false });
      const user = upsertUser(db, { plexUserId: '1', username: 'u', email: null, thumb: null, role: 'user' });
      const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      const headers = { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, 'x-csrf-token': session.csrfToken };
      for (const [method, url, payload] of [
        ['GET', '/api/requests/media/issues', undefined],
        ['POST', '/api/requests/media/issues', { mediaDbId: 5, issueType: 'video', message: 'Black screen' }],
        ['GET', '/api/requests/media/issues/101/comments', undefined],
        ['POST', '/api/requests/media/issues/101/comments', { body: 'x' }],
        ['POST', '/api/requests/media/issues/101/status', { status: 'resolved' }],
      ] as const) {
        const res = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
        expect(res.statusCode, `${method} ${url}`).toBe(404);
        expect(res.json()).toEqual({ error: expect.stringMatching(/not found|Unknown issue provider/i) });
      }
    });
  });

  describe('per-integration fetch seams', () => {
    it('sends Apprise and Uptime Kuma traffic through their own overrides only', async () => {
      db = openDatabase(':memory:');
      const appriseFetch = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
      const bannerFetch = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
      const config = loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        APP_ORIGIN: 'https://home.example.com',
        APPRISE_URL: 'http://apprise.lan:8000',
        APPRISE_CONFIG_KEY: 'hl-key',
        APPRISE_ADMIN_TAGS: 'ops',
        UPTIME_KUMA_URL: 'http://kuma.local:3001',
        UPTIME_KUMA_SLUG: 'main',
      });
      app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false, appriseFetch, bannerFetch });
      const user = upsertUser(db, { plexUserId: '2', username: 'v', email: null, thumb: null, role: 'user' });
      const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      const headers = { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
      await app.inject({ method: 'GET', url: '/api/banners', headers });

      const hosts = (f: typeof bannerFetch) => f.mock.calls.map(([input]) => new URL(String(input)).host);
      expect(hosts(bannerFetch).length).toBeGreaterThan(0);
      expect(hosts(bannerFetch).every((h) => h === 'kuma.local:3001')).toBe(true);
      expect(hosts(appriseFetch).every((h) => h === 'apprise.lan:8000')).toBe(true);
    });
  });
});
