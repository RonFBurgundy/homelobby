import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  AuthCompleteResponseSchema,
  AuthMeResponseSchema,
  AuthProvidersResponseSchema,
  AuthStartResponseSchema,
  PlexPinPollResponseSchema,
  PlexPinStartResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser, type IdentitySignInPolicy } from '../db/index.js';
import { PLEX_PIN_COOKIE_NAME } from '../routes/auth.js';
import { SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createAuthProviderRegistry,
  createPendingStore,
  type AuthIdentity,
  type AuthProviderAdapter,
} from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const PLEX_ENV = {
  NODE_ENV: 'test',
  COOKIE_SECURE: 'false',
  PLEX_SERVER_URL: 'http://plex.local:32400',
  PLEX_SERVER_TOKEN: 'server-token',
} as const;

function stubPlexAuth(overrides: Partial<PlexAuthClient> = {}): PlexAuthClient {
  return {
    createPin: async () => ({
      pinId: 777,
      code: 'WXYZ',
      authUrl: 'https://app.plex.tv/auth#?clientID=homelobby&code=WXYZ',
    }),
    checkPin: async () => ({ authToken: 'stub-user-token' }),
    getPlexUser: async () => ({
      plexUserId: '1001',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
    }),
    verifyServerAccess: async () => ({ allowed: true, role: 'admin' }),
    listDirectoryUsers: async () => [],
    ...overrides,
  };
}

function fakeIdentity(overrides: Partial<AuthIdentity> = {}): AuthIdentity {
  return {
    provider: 'fake-idp',
    externalId: 'idp-1',
    username: 'Dana',
    email: 'dana@example.com',
    emailVerified: true,
    thumb: null,
    role: 'user',
    ...overrides,
  };
}

function fakeCredentialsProvider(
  policy: IdentitySignInPolicy,
  identity: AuthIdentity = fakeIdentity(),
): AuthProviderAdapter {
  return {
    id: 'fake-idp',
    label: 'Fake IdP',
    kind: 'credentials',
    isConfigured: () => true,
    signInPolicy: () => policy,
    async verifyCredentials({ username, password }) {
      if (username === 'dana' && password === 'correct-horse') {
        return { status: 'ok', identity };
      }
      return { status: 'denied', reason: 'bad password' };
    },
  };
}

function fakeRedirectProvider(): AuthProviderAdapter {
  let polls = 0;
  return {
    id: 'fake-sso',
    label: 'Fake SSO',
    kind: 'redirect',
    isConfigured: () => true,
    signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
    async start() {
      polls = 0;
      return {
        clientRef: 'ref-1',
        authUrl: 'https://sso.example.com/authorize?state=abc',
        secret: 'server-only-secret',
        publicData: { expiresIn: 600 },
      };
    },
    async complete({ clientRef, secret, input }) {
      expect(clientRef).toBe('ref-1');
      expect(secret).toBe('server-only-secret');
      polls += 1;
      if (polls === 1 || input !== 'approved') {
        return { status: 'pending' };
      }
      return {
        status: 'ok',
        identity: fakeIdentity({ provider: 'fake-sso', externalId: 'sso-9', username: 'Sam', email: null }),
      };
    },
  };
}

describe('auth provider registry and routes', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(options: {
    readonly env?: Record<string, string>;
    readonly providers?: readonly AuthProviderAdapter[];
    readonly plexAuth?: Partial<PlexAuthClient>;
  } = {}): Promise<FastifyInstance> {
    db = openDatabase(':memory:');
    app = await buildApp({
      config: loadConfig({ ...PLEX_ENV, ...options.env }),
      db,
      plexAuth: stubPlexAuth(options.plexAuth),
      authProviders: options.providers ?? [],
      logger: false,
      startBackgroundWorkers: false,
    });
    return app;
  }

  function sessionCookie(res: { cookies: { name: string; value: string }[] }): string | undefined {
    return res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)?.value;
  }

  describe('registry', () => {
    it('rejects invalid and duplicate ids and filters by configuration', () => {
      const registry = createAuthProviderRegistry();
      const on = fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: true });
      registry.register(on);
      expect(() => registry.register(on)).toThrow(/Duplicate/);
      expect(() => registry.register({ ...on, id: 'Bad_Id' })).toThrow(/Invalid/);
      registry.register({ ...on, id: 'off', isConfigured: () => false });
      expect(registry.list().map((a) => a.id)).toEqual(['fake-idp', 'off']);
      expect(registry.listConfigured().map((a) => a.id)).toEqual(['fake-idp']);
      expect(registry.get('off')?.id).toBe('off');
      expect(registry.get('nope')).toBeUndefined();
    });
  });

  describe('pending store', () => {
    it('consumes once, enforces the nonce, expiry and the entry cap', () => {
      let nowMs = 1_000;
      const store = createPendingStore({ ttlMs: 100, maxEntries: 2, now: () => nowMs });
      const nonce = store.put('p', 'a', 's1');
      expect(store.claim('p', 'a', 'wrong')).toEqual({ status: 'invalid' });
      expect(store.claim('p', 'a', undefined)).toEqual({ status: 'invalid' });
      expect(store.claim('p', 'a', nonce)).toEqual({ status: 'ok', secret: 's1' });
      expect(store.claim('p', 'a', nonce)).toEqual({ status: 'busy' });
      store.release('p', 'a');
      expect(store.claim('p', 'a', nonce)).toEqual({ status: 'ok', secret: 's1' });
      expect(store.consume('p', 'a')).toBe(true);
      expect(store.consume('p', 'a')).toBe(false);

      const n1 = store.put('p', 'b', 's2');
      store.put('p', 'c', 's3');
      store.put('p', 'd', 's4');
      expect(store.claim('p', 'b', n1)).toEqual({ status: 'invalid' });

      const n5 = store.put('p', 'e', 's5');
      nowMs += 101;
      expect(store.claim('p', 'e', n5)).toEqual({ status: 'invalid' });
    });
  });

  describe('GET /api/auth/providers', () => {
    it('lists Plex when configured', async () => {
      const server = await setup();
      const res = await server.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(res.statusCode).toBe(200);
      expect(AuthProvidersResponseSchema.parse(res.json()).providers).toEqual([
        { id: 'plex', label: 'Plex', kind: 'redirect' },
      ]);
    });

    it('lists nothing when Plex is not configured, and 404s its generic start', async () => {
      const server = await setup({ env: { PLEX_SERVER_URL: '', PLEX_SERVER_TOKEN: '' } });
      const res = await server.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(AuthProvidersResponseSchema.parse(res.json()).providers).toEqual([]);
      const start = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      expect(start.statusCode).toBe(404);
    });

    it('lists fake providers alongside Plex and 404s unknown or wrong-kind lookups', async () => {
      const server = await setup({
        providers: [
          fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: true }),
          { ...fakeRedirectProvider(), id: 'hidden', isConfigured: () => false },
        ],
      });
      const res = await server.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(AuthProvidersResponseSchema.parse(res.json()).providers.map((p) => p.id)).toEqual([
        'plex',
        'fake-idp',
      ]);
      expect((await server.inject({ method: 'POST', url: '/api/auth/nope/start' })).statusCode).toBe(404);
      expect((await server.inject({ method: 'POST', url: '/api/auth/hidden/start' })).statusCode).toBe(404);
      expect((await server.inject({ method: 'POST', url: '/api/auth/fake-idp/start' })).statusCode).toBe(400);
      expect(
        (
          await server.inject({
            method: 'POST',
            url: '/api/auth/plex/credentials',
            payload: { username: 'a', password: 'b' },
          })
        ).statusCode,
      ).toBe(400);
    });
  });

  describe('generic Plex start/complete', () => {
    it('matches the legacy flow: session cookie, user, csrf', async () => {
      const server = await setup();
      const start = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      expect(start.statusCode).toBe(200);
      const body = AuthStartResponseSchema.parse(start.json());
      expect(body.clientRef).toBe('777');
      expect(body.pinId).toBe(777);
      expect(JSON.stringify(body)).not.toContain('server-token');
      const nonce = start.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      expect(nonce.length).toBeGreaterThan(0);

      const done = await server.inject({
        method: 'POST',
        url: '/api/auth/plex/complete',
        payload: { clientRef: body.clientRef },
        cookies: { [PLEX_PIN_COOKIE_NAME]: nonce },
      });
      expect(done.statusCode).toBe(200);
      const parsed = AuthCompleteResponseSchema.parse(done.json());
      expect(parsed.status).toBe('authenticated');
      if (parsed.status === 'authenticated') {
        expect(parsed.user).toMatchObject({ plexUserId: '1001', username: 'alice', role: 'admin', authProvider: 'plex' });
        expect(parsed.csrfToken.length).toBeGreaterThan(0);
      }
      const token = sessionCookie(done);
      expect(token).toBeTruthy();
      const me = AuthMeResponseSchema.parse(
        (
          await server.inject({
            method: 'GET',
            url: '/api/auth/me',
            cookies: { [SESSION_COOKIE_NAME]: token ?? '' },
          })
        ).json(),
      );
      expect(me.authenticated).toBe(true);
    });

    it('a PIN started on the legacy route can finish on the generic route and vice versa', async () => {
      const server = await setup();
      const pin = await server.inject({ method: 'POST', url: '/api/auth/plex/pin' });
      const pinBody = PlexPinStartResponseSchema.parse(pin.json());
      const nonce = pin.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      const done = await server.inject({
        method: 'POST',
        url: '/api/auth/plex/complete',
        payload: { clientRef: String(pinBody.pinId) },
        cookies: { [PLEX_PIN_COOKIE_NAME]: nonce },
      });
      expect(PlexPinPollResponseSchema.parse(done.json()).status).toBe('authenticated');
    });

    it('stays pending while plex.tv has no token, then completes', async () => {
      let token: string | null = null;
      const server = await setup({ plexAuth: { checkPin: async () => ({ authToken: token }) } });
      const start = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      const body = AuthStartResponseSchema.parse(start.json());
      const nonce = start.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      const poll = (): Promise<LightMyRequestResponse> =>
        server.inject({
          method: 'POST',
          url: '/api/auth/plex/complete',
          payload: { clientRef: body.clientRef },
          cookies: { [PLEX_PIN_COOKIE_NAME]: nonce },
        });
      expect((await poll()).json()).toEqual({ status: 'pending' });
      token = 'tok';
      expect(PlexPinPollResponseSchema.parse((await poll()).json()).status).toBe('authenticated');
    });

    it('rejects a replayed clientRef, a missing or wrong nonce, and an expired sign-in', async () => {
      const server = await setup();
      const start = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      const body = AuthStartResponseSchema.parse(start.json());
      const nonce = start.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      const complete = (cookies: Record<string, string>): Promise<LightMyRequestResponse> =>
        server.inject({
          method: 'POST',
          url: '/api/auth/plex/complete',
          payload: { clientRef: body.clientRef },
          cookies,
        });

      expect((await complete({})).statusCode).toBe(400);
      expect((await complete({ [PLEX_PIN_COOKIE_NAME]: 'wrong' })).statusCode).toBe(400);
      expect((await complete({ [PLEX_PIN_COOKIE_NAME]: nonce })).statusCode).toBe(200);
      expect((await complete({ [PLEX_PIN_COOKIE_NAME]: nonce })).statusCode).toBe(400);

      const second = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      const secondNonce = second.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      const realNow = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(realNow + 11 * 60 * 1000);
      expect((await complete({ [PLEX_PIN_COOKIE_NAME]: secondNonce })).statusCode).toBe(400);
    });

    it('denies an account without server access with 403 and no session', async () => {
      const server = await setup({ plexAuth: { verifyServerAccess: async () => ({ allowed: false }) } });
      const start = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      const body = AuthStartResponseSchema.parse(start.json());
      const nonce = start.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      const res = await server.inject({
        method: 'POST',
        url: '/api/auth/plex/complete',
        payload: { clientRef: body.clientRef },
        cookies: { [PLEX_PIN_COOKIE_NAME]: nonce },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'This Plex account does not have access to this server' });
      expect(sessionCookie(res)).toBeUndefined();
    });

    it('returns 502 and keeps the pending entry when plex.tv fails', async () => {
      let fail = true;
      const server = await setup({
        plexAuth: {
          checkPin: async () => {
            if (fail) throw new Error('plex.tv down');
            return { authToken: 'tok' };
          },
        },
      });
      const start = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      const body = AuthStartResponseSchema.parse(start.json());
      const nonce = start.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      const complete = (): Promise<LightMyRequestResponse> =>
        server.inject({
          method: 'POST',
          url: '/api/auth/plex/complete',
          payload: { clientRef: body.clientRef },
          cookies: { [PLEX_PIN_COOKIE_NAME]: nonce },
        });
      expect((await complete()).statusCode).toBe(502);
      fail = false;
      expect((await complete()).statusCode).toBe(200);
    });

    it('applies the shared forwardUrl validation', async () => {
      const server = await setup();
      const res = await server.inject({
        method: 'POST',
        url: '/api/auth/plex/start',
        payload: { forwardUrl: 'https://evil.example.com/x' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'Invalid forwardUrl origin' });
    });
  });

  describe('fake credentials provider (second integration, end to end)', () => {
    const login = (server: FastifyInstance, password = 'correct-horse'): Promise<LightMyRequestResponse> =>
      server.inject({
        method: 'POST',
        url: '/api/auth/fake-idp/credentials',
        payload: { username: 'dana', password },
      });

    it('signs a NEW user in with provider-scoped identity and no Plex id', async () => {
      const server = await setup({
        providers: [fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: true })],
      });
      const res = await login(server);
      expect(res.statusCode).toBe(200);
      const parsed = AuthCompleteResponseSchema.parse(res.json());
      expect(parsed.status).toBe('authenticated');
      if (parsed.status === 'authenticated') {
        expect(parsed.user).toMatchObject({
          authProvider: 'fake-idp',
          plexUserId: null,
          subject: 'fake-idp:idp-1',
          username: 'Dana',
          role: 'user',
        });
        expect(parsed.csrfToken.length).toBeGreaterThan(0);
      }
      const token = sessionCookie(res);
      expect(token).toBeTruthy();
      const me = AuthMeResponseSchema.parse(
        (
          await server.inject({
            method: 'GET',
            url: '/api/auth/me',
            cookies: { [SESSION_COOKIE_NAME]: token ?? '' },
          })
        ).json(),
      );
      expect(me.authenticated).toBe(true);
    });

    it('rejects a wrong password with 401 and no session, never echoing the reason', async () => {
      const server = await setup({
        providers: [fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: true })],
      });
      const res = await login(server, 'nope');
      expect(res.statusCode).toBe(401);
      expect(sessionCookie(res)).toBeUndefined();
      expect(JSON.stringify(res.json())).not.toContain('bad password');
      expect(db?.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
    });

    it('rejects an invalid body with 400', async () => {
      const server = await setup({
        providers: [fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: true })],
      });
      const res = await server.inject({
        method: 'POST',
        url: '/api/auth/fake-idp/credentials',
        payload: { username: '', password: 'x'.repeat(2000) },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 403 not_registered when the policy disallows auto-registration', async () => {
      const server = await setup({
        providers: [fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: false })],
      });
      const res = await login(server);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'No account for this sign-in. Ask an admin for access.' });
      expect(sessionCookie(res)).toBeUndefined();
    });

    it('links to an existing Plex user by verified email only when matchByVerifiedEmail is on', async () => {
      const seed = (database: Database.Database): number =>
        upsertUser(database, {
          plexUserId: '2002',
          username: 'dana-plex',
          email: 'dana@example.com',
          thumb: null,
          role: 'user',
        }).id;

      const linking = await setup({
        providers: [fakeCredentialsProvider({ matchByVerifiedEmail: true, autoRegister: false })],
      });
      const plexId = seed(db as Database.Database);
      const linked = AuthCompleteResponseSchema.parse((await login(linking)).json());
      expect(linked.status === 'authenticated' && linked.user.id).toBe(plexId);
      if (linked.status === 'authenticated') {
        expect(linked.user.plexUserId).toBe('2002');
      }
      await linking.close();
      db?.close();

      const strict = await setup({
        providers: [fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: true })],
      });
      const existingId = seed(db as Database.Database);
      const fresh = AuthCompleteResponseSchema.parse((await login(strict)).json());
      expect(fresh.status).toBe('authenticated');
      if (fresh.status === 'authenticated') {
        expect(fresh.user.id).not.toBe(existingId);
        expect(fresh.user.plexUserId).toBeNull();
      }
    });

    it('does not link on an unverified email even when matching is on', async () => {
      const server = await setup({
        providers: [
          fakeCredentialsProvider(
            { matchByVerifiedEmail: true, autoRegister: false },
            fakeIdentity({ emailVerified: false }),
          ),
        ],
      });
      upsertUser(db as Database.Database, {
        plexUserId: '2002',
        username: 'dana-plex',
        email: 'dana@example.com',
        thumb: null,
        role: 'user',
      });
      expect((await login(server)).statusCode).toBe(403);
    });

    it('rate limits /credentials to 10 attempts per window per IP', async () => {
      const server = await setup({
        providers: [fakeCredentialsProvider({ matchByVerifiedEmail: false, autoRegister: true })],
      });
      const codes: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        codes.push((await login(server, 'nope')).statusCode);
      }
      expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
      expect(codes[10]).toBe(429);
    });
  });

  describe('fake redirect provider', () => {
    it('start/complete round-trip keeps the secret server-side and scopes the cookie path', async () => {
      const server = await setup({ providers: [fakeRedirectProvider()] });
      const start = await server.inject({ method: 'POST', url: '/api/auth/fake-sso/start' });
      expect(start.statusCode).toBe(200);
      const body = AuthStartResponseSchema.parse(start.json());
      expect(body).toEqual({
        clientRef: 'ref-1',
        authUrl: 'https://sso.example.com/authorize?state=abc',
        expiresIn: 600,
      });
      expect(JSON.stringify(start.json())).not.toContain('server-only-secret');
      const cookie = start.cookies.find((c) => c.name === 'homelobby_auth_pending');
      expect(cookie?.path).toBe('/api/auth/fake-sso');
      expect(cookie?.httpOnly).toBe(true);

      const complete = (input: unknown): Promise<LightMyRequestResponse> =>
        server.inject({
          method: 'POST',
          url: '/api/auth/fake-sso/complete',
          payload: { clientRef: 'ref-1', input },
          cookies: { homelobby_auth_pending: cookie?.value ?? '' },
        });
      expect((await complete('approved')).json()).toEqual({ status: 'pending' });
      const ok = await complete('approved');
      expect(ok.statusCode).toBe(200);
      const parsed = AuthCompleteResponseSchema.parse(ok.json());
      expect(parsed.status).toBe('authenticated');
      if (parsed.status === 'authenticated') {
        expect(parsed.user).toMatchObject({ authProvider: 'fake-sso', subject: 'fake-sso:sso-9', plexUserId: null });
      }
      expect(sessionCookie(ok)).toBeTruthy();
      expect((await complete('approved')).statusCode).toBe(400);
    });

    it('rejects a nonce issued for a different provider', async () => {
      const server = await setup({ providers: [fakeRedirectProvider()] });
      const plexStart = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
      const plexNonce = plexStart.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
      await server.inject({ method: 'POST', url: '/api/auth/fake-sso/start' });
      const res = await server.inject({
        method: 'POST',
        url: '/api/auth/fake-sso/complete',
        payload: { clientRef: 'ref-1', input: 'approved' },
        cookies: { homelobby_auth_pending: plexNonce },
      });
      expect(res.statusCode).toBe(400);
    });
  });
});
