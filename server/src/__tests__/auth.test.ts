import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import {
  type AuthUser,
  AuthMeResponseSchema,
  PlexPinPollResponseSchema,
  PlexPinStartResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createService } from '../db/services.js';
import { PLEX_PIN_COOKIE_NAME, registerAuthRoutes } from '../routes/auth.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../security/sessions.js';
import { createPlexAuthClient, type PlexAuthClient } from '../services/plexAuth.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function xmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/xml' },
  });
}

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

describe('createPlexAuthClient', () => {
  it('createPin returns pinId, code, and valid app.plex.tv authUrl', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      PLEX_CLIENT_IDENTIFIER: 'homelobby-test-client',
      PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token',
    });

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = getRequestUrl(input);
      expect(url).toBe('https://plex.tv/api/v2/pins?strong=true');
      expect(init?.method).toBe('POST');
      const headers = new Headers(init?.headers);
      expect(headers.get('Accept')).toBe('application/json');
      expect(headers.get('X-Plex-Product')).toBe('Home Lobby');
      expect(headers.get('X-Plex-Client-Identifier')).toBe('homelobby-test-client');
      return jsonResponse({ id: 4242, code: 'ABCD1234' });
    });

    const client = createPlexAuthClient(config, fetchMock);
    const pin = await client.createPin();

    expect(pin.pinId).toBe(4242);
    expect(pin.code).toBe('ABCD1234');
    expect(pin.authUrl).toBe(
      'https://app.plex.tv/auth#?clientID=homelobby-test-client&code=ABCD1234&context%5Bdevice%5D%5Bproduct%5D=Home%20Lobby',
    );
  });

  it('checkPin forwards ?code= when provided and returns null while pending then authToken once claimed', async () => {
    const config = loadConfig({ NODE_ENV: 'test', PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token' });
    let callCount = 0;

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = getRequestUrl(input);
      callCount += 1;
      if (callCount === 1) {
        expect(url).toBe('https://plex.tv/api/v2/pins/4242');
        return jsonResponse({ authToken: null });
      }
      expect(url).toBe('https://plex.tv/api/v2/pins/4242?code=ABCD1234');
      return jsonResponse({ authToken: 'plex-user-token-xyz' });
    });

    const client = createPlexAuthClient(config, fetchMock);

    const pending = await client.checkPin(4242);
    expect(pending).toEqual({ authToken: null });

    const claimed = await client.checkPin(4242, 'ABCD1234');
    expect(claimed).toEqual({ authToken: 'plex-user-token-xyz' });
  });

  it('verifyServerAccess grants admin role to Plex server owner', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      PLEX_SERVER_TOKEN: 'server-owner-token',
      PLEX_MACHINE_ID: 'machine-123',
    });

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = getRequestUrl(input);
      expect(url).toBe('https://plex.tv/api/v2/user');
      const headers = new Headers(init?.headers);
      expect(headers.get('X-Plex-Token')).toBe('server-owner-token');
      return jsonResponse({
        id: 1001,
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
      });
    });

    const client = createPlexAuthClient(config, fetchMock);
    const access = await client.verifyServerAccess('1001');
    expect(access).toEqual({ allowed: true, role: 'admin' });
  });

  it('verifyServerAccess grants user role to shared server member from XML response', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      PLEX_SERVER_TOKEN: 'server-owner-token',
      PLEX_SERVER_URL: 'http://192.168.1.11:32400/',
    });

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = getRequestUrl(input);
      if (url === 'https://plex.tv/api/v2/user') {
        return jsonResponse({ id: 1001, username: 'alice' });
      }
      if (url === 'http://192.168.1.11:32400/identity') {
        return jsonResponse({
          MediaContainer: { machineIdentifier: 'machine-resolved-abc' },
        });
      }
      if (url === 'https://plex.tv/api/servers/machine-resolved-abc/shared_servers') {
        const headers = new Headers(init?.headers);
        expect(headers.get('X-Plex-Token')).toBe('server-owner-token');
        expect(headers.get('Accept')).toBeNull();
        return xmlResponse(`
          <MediaContainer size="2">
            <SharedServer id="1" userID="2002" username="alice" acceptedAt="1700000000" />
            <SharedServer id="2" userID="3003" username="bob" acceptedAt="1700000001" />
          </MediaContainer>
        `);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const client = createPlexAuthClient(config, fetchMock);
    const access = await client.verifyServerAccess('2002');
    expect(access).toEqual({ allowed: true, role: 'user' });
  });

  it('verifyServerAccess rejects non-member Plex account', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      PLEX_SERVER_TOKEN: 'server-owner-token',
      PLEX_MACHINE_ID: 'machine-123',
    });

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = getRequestUrl(input);
      if (url === 'https://plex.tv/api/v2/user') {
        return jsonResponse({ id: 1001, username: 'alice' });
      }
      if (url === 'https://plex.tv/api/servers/machine-123/shared_servers') {
        return xmlResponse(`
          <MediaContainer size="1">
            <SharedServer id="1" userID="2002" username="alice" acceptedAt="1700000000" />
          </MediaContainer>
        `);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const client = createPlexAuthClient(config, fetchMock);
    const access = await client.verifyServerAccess('9999');
    expect(access).toEqual({ allowed: false });
  });

  it('verifyServerAccess rejects pending unaccepted invites while allowing accepted shares', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      PLEX_SERVER_TOKEN: 'server-owner-token',
      PLEX_MACHINE_ID: 'machine-123',
    });

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = getRequestUrl(input);
      if (url === 'https://plex.tv/api/v2/user') {
        return jsonResponse({ id: 1001, username: 'alice' });
      }
      if (url === 'https://plex.tv/api/servers/machine-123/shared_servers') {
        return xmlResponse(`
          <MediaContainer size="3">
            <SharedServer id="1" userID="2002" username="alice" acceptedAt="1700000000" />
            <SharedServer id="2" userID="3003" username="pending-bob" acceptedAt="" />
            <SharedServer id="3" userID="4004" username="missing-attr" />
          </MediaContainer>
        `);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const client = createPlexAuthClient(config, fetchMock);
    expect(await client.verifyServerAccess('2002')).toEqual({ allowed: true, role: 'user' });
    expect(await client.verifyServerAccess('3003')).toEqual({ allowed: false });
    expect(await client.verifyServerAccess('4004')).toEqual({ allowed: false });
  });

  it('verifyServerAccess rejects SSRF-blocked PLEX_SERVER_URL when resolving machineId', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      PLEX_SERVER_TOKEN: 'server-owner-token',
      PLEX_SERVER_URL: 'http://169.254.169.254/latest/meta-data',
    });

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = getRequestUrl(input);
      if (url === 'https://plex.tv/api/v2/user') {
        return jsonResponse({ id: 1001, username: 'alice' });
      }
      throw new Error(`SSRF URL should not be fetched: ${url}`);
    });

    const client = createPlexAuthClient(config, fetchMock);
    await expect(client.verifyServerAccess('2002')).rejects.toThrow(/Invalid PLEX_SERVER_URL/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('/api/auth routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  function createStubPlexAuth(overrides: Partial<PlexAuthClient> = {}): PlexAuthClient {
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
        thumb: 'https://plex.tv/avatar.png',
      }),
      verifyServerAccess: async () => ({ allowed: true, role: 'admin' }),
      listDirectoryUsers: async () => [],
      ...overrides,
    };
  }

  async function setupApp(overrides: Partial<PlexAuthClient> = {}): Promise<FastifyInstance> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token' });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
      plexAuth: createStubPlexAuth(overrides),
      logger: false,
    });
    return app;
  }

  async function startPin(
    server: FastifyInstance,
  ): Promise<{ readonly pinId: number; readonly pinCookie: string }> {
    const pinRes = await server.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    expect(pinRes.statusCode).toBe(200);
    const body = PlexPinStartResponseSchema.parse(pinRes.json());
    const cookie = pinRes.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME);
    expect(cookie).toBeDefined();
    return { pinId: body.pinId, pinCookie: cookie?.value ?? '' };
  }

  it('GET /api/auth/me returns authenticated:false when no cookie is present', async () => {
    const server = await setupApp();
    const res = await server.inject({ method: 'GET', url: '/api/auth/me' });

    expect(res.statusCode).toBe(200);
    const body = AuthMeResponseSchema.parse(res.json());
    expect(body).toEqual({ authenticated: false, user: null });
  });

  it('POST /api/auth/plex/pin returns pinId, code, authUrl, and sets HttpOnly PIN cookie', async () => {
    const server = await setupApp();
    const res = await server.inject({ method: 'POST', url: '/api/auth/plex/pin' });

    expect(res.statusCode).toBe(200);
    const body = PlexPinStartResponseSchema.parse(res.json());
    expect(body.pinId).toBe(777);
    expect(body.code).toBe('WXYZ');
    expect(body.authUrl).toContain('https://app.plex.tv/auth');
    const pinCookie = res.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME);
    expect(pinCookie).toBeDefined();
    expect(pinCookie?.httpOnly).toBe(true);
    expect(pinCookie?.sameSite).toBe('Lax');
    expect(pinCookie?.path).toBe('/api/auth/plex');
  });

  it('POST /api/auth/plex/pin forwards valid same-origin forwardUrl and rejects cross-origin', async () => {
    const createPinMock = vi.fn<PlexAuthClient['createPin']>(async (options) => ({
      pinId: 778,
      code: 'FWRD',
      authUrl: options?.forwardUrl
        ? `https://app.plex.tv/auth#?clientID=homelobby&code=FWRD&forwardUrl=${encodeURIComponent(options.forwardUrl)}`
        : 'https://app.plex.tv/auth#?clientID=homelobby&code=FWRD',
    }));
    const server = await setupApp({ createPin: createPinMock });

    const okRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/pin',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: { forwardUrl: 'http://localhost:5173/' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(createPinMock).toHaveBeenCalledWith({ forwardUrl: 'http://localhost:5173/' });
    expect(PlexPinStartResponseSchema.parse(okRes.json()).authUrl).toContain(
      `forwardUrl=${encodeURIComponent('http://localhost:5173/')}`,
    );

    const badRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/pin',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: { forwardUrl: 'https://evil.example/phish' },
    });
    expect(badRes.statusCode).toBe(400);
  });

  it('POST /api/auth/plex/poll returns pending when PIN is unclaimed and forwards code', async () => {
    const checkPinMock = vi.fn<PlexAuthClient['checkPin']>(async () => ({ authToken: null }));
    const server = await setupApp({
      checkPin: checkPinMock,
    });
    const { pinId, pinCookie } = await startPin(server);

    const res = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });

    expect(res.statusCode).toBe(200);
    const body = PlexPinPollResponseSchema.parse(res.json());
    expect(body).toEqual({ status: 'pending' });
    expect(res.cookies).toHaveLength(0);
    expect(checkPinMock).toHaveBeenCalledWith(777, 'WXYZ');
  });

  it('POST /api/auth/plex/poll rejects invalid pinId with 400', async () => {
    const server = await setupApp();

    const res = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId: -5 },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'Invalid PIN request' });
  });

  it('POST /api/auth/plex/poll rejects missing/mismatched PIN cookie and blocks replay after first auth', async () => {
    const server = await setupApp();
    const { pinId, pinCookie } = await startPin(server);

    // Poll without cookie -> 400
    const noCookieRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
    });
    expect(noCookieRes.statusCode).toBe(400);
    expect(noCookieRes.json()).toEqual({ error: 'Invalid or expired sign-in session' });

    // Poll with wrong cookie -> 400
    const wrongCookieRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: 'wrong-nonce-value' },
    });
    expect(wrongCookieRes.statusCode).toBe(400);
    expect(wrongCookieRes.json()).toEqual({ error: 'Invalid or expired sign-in session' });

    // First valid poll -> 200 authenticated
    const firstAuthRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });
    expect(firstAuthRes.statusCode).toBe(200);
    expect(PlexPinPollResponseSchema.parse(firstAuthRes.json()).status).toBe('authenticated');

    // Replay of the same pinId + cookie -> 400
    const replayRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });
    expect(replayRes.statusCode).toBe(400);
    expect(replayRes.json()).toEqual({ error: 'Invalid or expired sign-in session' });
  });

  it('POST /api/auth/plex/poll sets HttpOnly session cookie and authenticates owner as admin', async () => {
    const server = await setupApp();
    const { pinId, pinCookie } = await startPin(server);

    const pollRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });

    expect(pollRes.statusCode).toBe(200);
    const body = PlexPinPollResponseSchema.parse(pollRes.json());
    expect(body.status).toBe('authenticated');
    if (body.status === 'authenticated') {
      expect(body.user.plexUserId).toBe('1001');
      expect(body.user.role).toBe('admin');
      expect(body.csrfToken.length).toBeGreaterThan(10);
    }

    const sessionCookie = pollRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe('Lax');
    expect(sessionCookie?.path).toBe('/');

    const meRes = await server.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { [SESSION_COOKIE_NAME]: sessionCookie?.value ?? '' },
    });
    expect(meRes.statusCode).toBe(200);
    const meBody = AuthMeResponseSchema.parse(meRes.json());
    expect(meBody.authenticated).toBe(true);
    if (meBody.authenticated) {
      expect(meBody.user.role).toBe('admin');
    }
  });

  it('POST /api/auth/plex/poll authenticates shared member as user', async () => {
    const server = await setupApp({
      getPlexUser: async () => ({
        plexUserId: '2002',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
      }),
      verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
    });
    const { pinId, pinCookie } = await startPin(server);

    const pollRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });

    expect(pollRes.statusCode).toBe(200);
    const body = PlexPinPollResponseSchema.parse(pollRes.json());
    expect(body.status).toBe('authenticated');
    if (body.status === 'authenticated') {
      expect(body.user.plexUserId).toBe('2002');
      expect(body.user.role).toBe('user');
    }
  });

  it('POST /api/auth/plex/poll returns 403 and no cookie for non-member Plex user', async () => {
    const server = await setupApp({
      getPlexUser: async () => ({
        plexUserId: '9999',
        username: 'stranger',
        email: null,
        thumb: null,
      }),
      verifyServerAccess: async () => ({ allowed: false }),
    });
    const { pinId, pinCookie } = await startPin(server);

    const pollRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });

    expect(pollRes.statusCode).toBe(403);
    expect(pollRes.cookies).toHaveLength(0);
  });

  it('POST /api/auth/logout rejects missing/bad CSRF with 403 and revokes session with valid CSRF', async () => {
    const server = await setupApp();
    const { pinId, pinCookie } = await startPin(server);

    const pollRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });
    const pollBody = PlexPinPollResponseSchema.parse(pollRes.json());
    expect(pollBody.status).toBe('authenticated');
    const csrfToken = pollBody.status === 'authenticated' ? pollBody.csrfToken : '';
    const sessionToken =
      pollRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)?.value ?? '';

    const missingCsrfRes = await server.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { [SESSION_COOKIE_NAME]: sessionToken },
    });
    expect(missingCsrfRes.statusCode).toBe(403);

    const badCsrfRes = await server.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { [SESSION_COOKIE_NAME]: sessionToken },
      headers: { [CSRF_HEADER_NAME]: 'wrong-csrf-token' },
    });
    expect(badCsrfRes.statusCode).toBe(403);

    const validLogoutRes = await server.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { [SESSION_COOKIE_NAME]: sessionToken },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(validLogoutRes.statusCode).toBe(200);
    expect(validLogoutRes.json()).toEqual({ ok: true });

    const meAfterRes = await server.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { [SESSION_COOKIE_NAME]: sessionToken },
    });
    expect(meAfterRes.statusCode).toBe(200);
    expect(AuthMeResponseSchema.parse(meAfterRes.json())).toEqual({
      authenticated: false,
      user: null,
    });
  });

  it('POST /api/auth/logout-all revokes all sessions for the current user', async () => {
    let nextPinId = 777;
    const server = await setupApp({
      createPin: async () => {
        const id = nextPinId++;
        return {
          pinId: id,
          code: `CODE${id}`,
          authUrl: `https://app.plex.tv/auth#?clientID=homelobby&code=CODE${id}`,
        };
      },
    });

    const pin1 = await startPin(server);
    const poll1 = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId: pin1.pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pin1.pinCookie },
    });
    const body1 = PlexPinPollResponseSchema.parse(poll1.json());
    const token1 = poll1.cookies.find((c) => c.name === SESSION_COOKIE_NAME)?.value ?? '';
    const csrf1 = body1.status === 'authenticated' ? body1.csrfToken : '';

    const pin2 = await startPin(server);
    const poll2 = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId: pin2.pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pin2.pinCookie },
    });
    const token2 = poll2.cookies.find((c) => c.name === SESSION_COOKIE_NAME)?.value ?? '';

    const logoutAllRes = await server.inject({
      method: 'POST',
      url: '/api/auth/logout-all',
      cookies: { [SESSION_COOKIE_NAME]: token1 },
      headers: { [CSRF_HEADER_NAME]: csrf1 },
    });

    expect(logoutAllRes.statusCode).toBe(200);
    expect(logoutAllRes.json()).toEqual({ ok: true, revokedCount: 2 });

    const me1 = await server.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { [SESSION_COOKIE_NAME]: token1 },
    });
    expect(AuthMeResponseSchema.parse(me1.json())).toEqual({
      authenticated: false,
      user: null,
    });

    const me2 = await server.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { [SESSION_COOKIE_NAME]: token2 },
    });
    expect(AuthMeResponseSchema.parse(me2.json())).toEqual({
      authenticated: false,
      user: null,
    });
  });

  it('blocks cross-origin state-changing /api/* requests with 403', async () => {
    const server = await setupApp();

    const blockedRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/pin',
      headers: { origin: 'https://evil.example' },
    });
    expect(blockedRes.statusCode).toBe(403);
    expect(blockedRes.json()).toEqual({ error: 'Cross-origin request blocked' });

    const allowedRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/pin',
      headers: { origin: 'http://localhost:5173' },
    });
    expect(allowedRes.statusCode).toBe(200);
  });

  it('POST /api/admin/users/:id/revoke-sessions allows admin to revoke target user sessions', async () => {
    const server = await setupApp();
    expect(db).toBeDefined();
    const database = db as Database.Database;
    const sessionSecret = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }).sessionSecret;

    const adminUser = upsertUser(database, {
      plexUserId: 'admin-1',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'admin',
    });
    const targetUser = upsertUser(database, {
      plexUserId: 'member-2',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });

    const adminSession = createSession(database, {
      userId: adminUser.id,
      ttlDays: 14,
      sessionSecret,
    });
    const targetSession1 = createSession(database, {
      userId: targetUser.id,
      ttlDays: 14,
      sessionSecret,
    });
    const targetSession2 = createSession(database, {
      userId: targetUser.id,
      ttlDays: 14,
      sessionSecret,
    });

    // Non-admin user receives 403
    const forbiddenRes = await server.inject({
      method: 'POST',
      url: `/api/admin/users/${targetUser.id}/revoke-sessions`,
      cookies: { [SESSION_COOKIE_NAME]: targetSession1.rawToken },
      headers: { [CSRF_HEADER_NAME]: targetSession1.csrfToken },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // Invalid user ID receives 400
    const invalidIdRes = await server.inject({
      method: 'POST',
      url: '/api/admin/users/not-a-number/revoke-sessions',
      cookies: { [SESSION_COOKIE_NAME]: adminSession.rawToken },
      headers: { [CSRF_HEADER_NAME]: adminSession.csrfToken },
    });
    expect(invalidIdRes.statusCode).toBe(400);

    // Admin revokes target user's sessions
    const revokeRes = await server.inject({
      method: 'POST',
      url: `/api/admin/users/${targetUser.id}/revoke-sessions`,
      cookies: { [SESSION_COOKIE_NAME]: adminSession.rawToken },
      headers: { [CSRF_HEADER_NAME]: adminSession.csrfToken },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json()).toEqual({ ok: true, revokedCount: 2 });

    // Both target sessions are now invalidated
    for (const rawToken of [targetSession1.rawToken, targetSession2.rawToken]) {
      const meRes = await server.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: rawToken },
      });
      expect(AuthMeResponseSchema.parse(meRes.json())).toEqual({
        authenticated: false,
        user: null,
      });
    }
  });

  it('COOKIE_DOMAIN scopes session cookies across subdomains when configured', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      APP_ORIGIN: 'https://home.example.com',
      COOKIE_DOMAIN: '.example.com',
      COOKIE_SECURE: 'true',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      PLEX_SERVER_URL: 'http://plex.local:32400',
      PLEX_SERVER_TOKEN: 'server-token',
    });
    expect(config.cookieDomain).toBe('.example.com');

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        COOKIE_DOMAIN: 'https://bad.example.com',
      }),
    ).toThrow();

    const testDb = openDatabase(':memory:');
    db = testDb;
    const server = await buildApp({
      config,
      db: testDb,
      logger: false,
      plexAuth: createStubPlexAuth(),
    });
    app = server;

    const { pinId, pinCookie } = await startPin(server);
    const pollRes = await server.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId },
      headers: { host: 'home.example.com' },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });
    expect(pollRes.statusCode).toBe(200);
    const sessionCookie = pollRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
    expect(sessionCookie?.domain).toBe('.example.com');
  });

  it('GET /api/auth/verify enforces Plex session, optional redirect, identity headers, and per-service visibility', async () => {
    const server = await setupApp();
    if (!db) {
      throw new Error('Expected test database');
    }

    const adminUser = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'admin',
    });
    const memberUser = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice-member',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const otherUser = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: null,
      thumb: null,
      role: 'user',
    });

    const testSecret = 'dev-only-insecure-session-secret';
    const adminSession = createSession(db, { userId: adminUser.id, ttlDays: 7 }, testSecret);
    const memberSession = createSession(db, { userId: memberUser.id, ttlDays: 7 }, testSecret);
    const otherSession = createSession(db, { userId: otherUser.id, ttlDays: 7 }, testSecret);

    createService(db, {
      slug: 'calibre',
      name: 'Calibre-Web',
      description: 'Books',
      category: 'books',
      launchUrl: 'https://books.example.com',
      healthProbeUrl: null,
      icon: 'book',
      visibility: 'all_users',
      allowedSubjects: [],
      sortOrder: 10,
      enabled: true,
    });
    createService(db, {
      slug: 'rmab',
      name: 'Readmeabook',
      description: 'Allowlist books',
      category: 'books',
      launchUrl: 'https://rmab.example.com',
      healthProbeUrl: null,
      icon: 'book',
      visibility: 'allowlist',
      allowedSubjects: ['plex:plex-alice'],
      sortOrder: 20,
      enabled: true,
    });
    createService(db, {
      slug: 'admin-panel',
      name: 'Admin Panel',
      description: 'Admin only',
      category: 'utilities',
      launchUrl: 'https://admin.example.com',
      healthProbeUrl: null,
      icon: 'server',
      visibility: 'admin_only',
      allowedSubjects: [],
      sortOrder: 30,
      enabled: true,
    });

    // Unauthenticated returns 401 by default
    const unauthRes = await server.inject({ method: 'GET', url: '/api/auth/verify' });
    expect(unauthRes.statusCode).toBe(401);
    expect(unauthRes.headers['cache-control']).toBe('no-store');

    // Unauthenticated with redirect=1 returns 302 to configured APP_ORIGIN
    const redirectRes = await server.inject({
      method: 'GET',
      url: '/api/auth/verify?redirect=1',
    });
    expect(redirectRes.statusCode).toBe(302);
    expect(redirectRes.headers['location']).toBe('http://localhost:5173/');

    // Authenticated member returns 200 + identity headers
    const okRes = await server.inject({
      method: 'GET',
      url: '/api/auth/verify?service=calibre',
      cookies: { [SESSION_COOKIE_NAME]: memberSession.rawToken },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['remote-user']).toBe('alice-member');
    expect(okRes.headers['remote-email']).toBe('alice@example.com');
    expect(okRes.headers['remote-role']).toBe('user');
    expect(okRes.headers['x-auth-user']).toBe('alice-member');
    expect(okRes.headers['x-plex-user-id']).toBe('plex-alice');

    // Allowlist allows alice, blocks bob, allows admin
    const aliceRmab = await server.inject({
      method: 'GET',
      url: '/api/auth/verify?service=rmab',
      cookies: { [SESSION_COOKIE_NAME]: memberSession.rawToken },
    });
    expect(aliceRmab.statusCode).toBe(200);

    const bobRmab = await server.inject({
      method: 'GET',
      url: '/api/auth/verify?service=rmab',
      cookies: { [SESSION_COOKIE_NAME]: otherSession.rawToken },
    });
    expect(bobRmab.statusCode).toBe(403);

    // Admin-only blocks regular user, allows admin
    const memberAdmin = await server.inject({
      method: 'GET',
      url: '/api/auth/verify?service=admin-panel',
      cookies: { [SESSION_COOKIE_NAME]: memberSession.rawToken },
    });
    expect(memberAdmin.statusCode).toBe(403);

    const adminCheck = await server.inject({
      method: 'GET',
      url: '/api/auth/verify?service=admin-panel',
      cookies: { [SESSION_COOKIE_NAME]: adminSession.rawToken },
    });
    expect(adminCheck.statusCode).toBe(200);

    // Unknown service slug fails closed with 403
    const unknownSvc = await server.inject({
      method: 'GET',
      url: '/api/auth/verify?service=does-not-exist',
      cookies: { [SESSION_COOKIE_NAME]: adminSession.rawToken },
    });
    expect(unknownSvc.statusCode).toBe(403);
  });
});

describe('/api/auth/plex/poll onSignIn hook', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  const plexAuth: PlexAuthClient = {
    createPin: async () => ({
      pinId: 901,
      code: 'HOOK',
      authUrl: 'https://app.plex.tv/auth#?clientID=homelobby&code=HOOK',
    }),
    checkPin: async () => ({ authToken: 'stub-user-token' }),
    getPlexUser: async () => ({
      plexUserId: '4242',
      username: 'carol',
      email: 'carol@example.com',
      thumb: null,
    }),
    verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
    listDirectoryUsers: async () => [],
  };

  async function pollWith(onSignIn: (user: AuthUser) => void): Promise<{
    statusCode: number;
    body: unknown;
  }> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token' });
    db = openDatabase(':memory:');
    app = Fastify({ logger: false });
    await app.register(cookie);
    await registerAuthRoutes(app, { db, config, plexAuth, onSignIn });

    const pinRes = await app.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    const pinBody = PlexPinStartResponseSchema.parse(pinRes.json());
    const pinCookie = pinRes.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
    const pollRes = await app.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId: pinBody.pinId },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });
    return { statusCode: pollRes.statusCode, body: pollRes.json() };
  }

  it('calls onSignIn once with the upserted user after a successful poll', async () => {
    const onSignIn = vi.fn<(user: AuthUser) => void>();
    const res = await pollWith(onSignIn);
    expect(res.statusCode).toBe(200);
    expect(PlexPinPollResponseSchema.parse(res.body).status).toBe('authenticated');
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(onSignIn.mock.calls[0]?.[0]).toMatchObject({ plexUserId: '4242', username: 'carol' });
  });

  it('still returns authenticated when onSignIn throws', async () => {
    const onSignIn = vi.fn<(user: AuthUser) => void>(() => {
      throw new Error('hook exploded');
    });
    const res = await pollWith(onSignIn);
    expect(res.statusCode).toBe(200);
    expect(PlexPinPollResponseSchema.parse(res.body).status).toBe('authenticated');
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });
});
