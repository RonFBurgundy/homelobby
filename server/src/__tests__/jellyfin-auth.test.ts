import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AuthCompleteResponseSchema,
  AuthProvidersResponseSchema,
  FeatureAccessListResponseSchema,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createJellyfinClient, normalizeJellyfinId, type JellyfinClient } from '../providers/jellyfin.js';
import { createSeerrClient } from '../providers/seerr.js';
import { createJellyfinAuthProvider } from '../services/auth/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import { createJellyfinUserDirectoryAdapter } from '../services/userDirectory/index.js';

const SERVER_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const ALICE_ID = '11111111111111111111111111111111';
const BOB_ID = '22222222-2222-2222-2222-222222222222';
const SECRET_TOKEN = 'jf-access-token-SECRET';

interface Recorded {
  readonly method: string;
  readonly url: string;
  readonly authorization: string;
  readonly body: string;
}

interface Mock {
  readonly fetchImpl: typeof fetch;
  readonly calls: Recorded[];
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function user(id: string, name: string, policy: Record<string, boolean> = {}): Record<string, unknown> {
  return { Id: id, Name: name, Path: '/srv/secret/path', Policy: { IsAdministrator: false, IsDisabled: false, IsHidden: false, ...policy } };
}

function createJellyfinMock(): Mock {
  const calls: Recorded[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ method: init?.method ?? 'GET', url, authorization: headers.get('authorization') ?? '', body });
    const path = new URL(url).pathname;
    if (path === '/Users/AuthenticateByName') {
      const { Username, Pw } = JSON.parse(body) as { Username: string; Pw: string };
      if (Pw !== 'right') return new Response('bad', { status: 401 });
      const table: Record<string, Record<string, unknown>> = {
        alice: user(ALICE_ID, 'alice', { IsAdministrator: true }),
        bob: user(BOB_ID, 'bob'),
        dave: user('44444444444444444444444444444444', 'dave', { IsDisabled: true }),
      };
      const found = table[Username];
      if (!found) return new Response('bad', { status: 401 });
      return jsonResponse({ User: found, AccessToken: SECRET_TOKEN, ServerId: SERVER_ID.toUpperCase(), SessionInfo: { Id: 'x' } });
    }
    if (path === '/Sessions/Logout') return new Response(null, { status: 204 });
    if (path === '/System/Info/Public') return jsonResponse({ Id: SERVER_ID, ServerName: 'Home', Version: '12.0.0', LocalAddress: 'http://10.0.0.5' });
    if (path === '/Users') {
      return jsonResponse([
        user(ALICE_ID, 'alice', { IsAdministrator: true }),
        user('33333333333333333333333333333333', 'hidden-hal', { IsHidden: true }),
        user('44444444444444444444444444444444', 'dave', { IsDisabled: true }),
        { Name: 'malformed' },
      ]);
    }
    if (path === '/QuickConnect/Enabled') return jsonResponse(true);
    if (path === '/QuickConnect/Initiate') return jsonResponse({ Code: '123456', Secret: 'qc-secret', Authenticated: false });
    if (path === '/QuickConnect/Connect') {
      return jsonResponse({ Authenticated: new URL(url).searchParams.get('secret') === 'qc-approved' });
    }
    if (path === '/Users/AuthenticateWithQuickConnect') {
      return jsonResponse({ User: user(ALICE_ID, 'alice'), AccessToken: SECRET_TOKEN, ServerId: SERVER_ID });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function stubEnv(values: Record<string, string>): IntegrationEnv {
  const get = (name: string): string => values[name] ?? '';
  return { get, isSet: (name) => get(name) !== '' };
}

function clientFor(mock: Mock, values: Record<string, string> = {}): JellyfinClient {
  return createJellyfinClient({
    env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.20:8096/', JELLYFIN_API_KEY: 'dashboard-key', ...values }),
    version: '0.1.0',
    fetchImpl: mock.fetchImpl,
  });
}

describe('Jellyfin client', () => {
  it('sends the exact MediaBrowser header, no Token for login, URL-encoded values', async () => {
    const mock = createJellyfinMock();
    await clientFor(mock).authenticateByName('alice', 'right');
    const call = mock.calls[0];
    expect(call?.method).toBe('POST');
    expect(call?.url).toBe('http://192.168.1.20:8096/Users/AuthenticateByName');
    expect(call?.authorization).toMatch(
      /^MediaBrowser Client="HomeLobby", Device="HomeLobby", DeviceId="homelobby-[0-9a-f]{16}", Version="0\.1\.0"$/,
    );
    expect(call?.authorization).not.toContain('Token=');
    expect(JSON.parse(call?.body ?? '{}')).toEqual({ Username: 'alice', Pw: 'right' });
  });

  it('uses a per-user device id and the user token only for logout', async () => {
    const mock = createJellyfinMock();
    const client = clientFor(mock);
    await client.authenticateByName('alice', 'right');
    await client.authenticateByName('bob', 'right');
    const [a, b] = mock.calls;
    expect(a?.authorization).not.toBe(b?.authorization);
    await client.logoutSession('tok en"', 'alice');
    const logout = mock.calls[2];
    expect(logout?.url).toBe('http://192.168.1.20:8096/Sessions/Logout');
    expect(logout?.authorization).toContain('Token="tok%20en%22"');
  });

  it('returns invalid on 401 and throws on other failures', async () => {
    const mock = createJellyfinMock();
    expect(await clientFor(mock).authenticateByName('alice', 'wrong')).toEqual({ status: 'invalid' });
    const broken = createJellyfinClient({
      env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.20:8096' }),
      version: '0.1.0',
      fetchImpl: (async () => new Response('x', { status: 500 })) as unknown as typeof fetch,
    });
    await expect(broken.authenticateByName('a', 'b')).rejects.toThrow(/500/);
  });

  it('lists users with the API key, whitelisting fields and skipping malformed entries', async () => {
    const mock = createJellyfinMock();
    const users = await clientFor(mock).listUsers();
    expect(users.map((u) => u.name)).toEqual(['alice', 'hidden-hal', 'dave']);
    expect(JSON.stringify(users)).not.toContain('/srv/secret');
    expect(mock.calls[0]?.authorization).toContain('Token="dashboard-key"');
    const keyless = createJellyfinClient({ env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.20:8096' }), version: '1', fetchImpl: mock.fetchImpl });
    expect(await keyless.listUsers()).toEqual([]);
  });

  it('reads public system info and drives the Quick Connect calls', async () => {
    const mock = createJellyfinMock();
    const client = clientFor(mock);
    expect(await client.getSystemInfo()).toEqual({ serverId: SERVER_ID, serverName: 'Home', version: '12.0.0' });
    expect(await client.quickConnectEnabled()).toBe(true);
    expect(await client.initiateQuickConnect()).toEqual({ code: '123456', secret: 'qc-secret' });
    expect(await client.connectQuickConnect('qc-secret')).toBe(false);
    expect(await client.connectQuickConnect('qc-approved')).toBe(true);
    const result = await client.authenticateWithQuickConnect('qc-approved');
    expect(result.status === 'ok' && result.session.user.id).toBe(ALICE_ID);
  });

  it('rejects an SSRF-unsafe base URL', async () => {
    const mock = createJellyfinMock();
    const client = clientFor(mock, { JELLYFIN_URL: 'http://169.254.169.254' });
    await expect(client.authenticateByName('a', 'b')).rejects.toThrow(/Invalid JELLYFIN_URL/);
    expect(mock.calls).toHaveLength(0);
  });

  it('normalizes dashed and upper-case ids', () => {
    expect(normalizeJellyfinId('AAAA-bbbb')).toBe('aaaabbbb');
  });
});

describe('Jellyfin sign-in and directory', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network access is not allowed in tests');
    }));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(configured = true): Promise<{ app: FastifyInstance; db: Database.Database; mock: Mock }> {
    const mock = createJellyfinMock();
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://plex.local:32400',
      PLEX_SERVER_TOKEN: 'server-token',
      ...(configured ? { JELLYFIN_URL: 'http://192.168.1.20:8096', JELLYFIN_API_KEY: 'dashboard-key' } : {}),
    });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
      ...(configured ? { jellyfin: clientFor(mock) } : {}),
      logger: false,
      startBackgroundWorkers: false,
    });
    return { app, db, mock };
  }

  const login = (server: FastifyInstance, username: string, password: string) =>
    server.inject({ method: 'POST', url: '/api/auth/jellyfin/credentials', payload: { username, password } });

  it('lists Jellyfin as a credentials provider only when configured', async () => {
    const on = await setup(true);
    const res = await on.app.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(AuthProvidersResponseSchema.parse(res.json()).providers).toContainEqual({
      id: 'jellyfin',
      label: 'Jellyfin',
      kind: 'credentials',
    });
    await app?.close();
    db?.close();
    const off = await setup(false);
    const offRes = await off.app.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(AuthProvidersResponseSchema.parse(offRes.json()).providers.map((p) => p.id)).toEqual(['plex']);
    expect((await login(off.app, 'alice', 'right')).statusCode).toBe(404);
  });

  it('creates a user with a jellyfin subject, maps admin, logs the Jellyfin session out and never leaks the token', async () => {
    const { app: server, mock, db: database } = await setup();
    const res = await login(server, 'alice', 'right');
    expect(res.statusCode).toBe(200);
    const parsed = AuthCompleteResponseSchema.parse(res.json());
    expect(parsed.status).toBe('authenticated');
    if (parsed.status === 'authenticated') {
      expect(parsed.user).toMatchObject({
        authProvider: 'jellyfin',
        subject: `jellyfin:${SERVER_ID}:${ALICE_ID}`,
        plexUserId: null,
        username: 'alice',
        email: null,
        role: 'admin',
      });
    }
    expect(res.cookies.some((c) => c.name === SESSION_COOKIE_NAME)).toBe(true);

    expect(mock.calls.map((c) => new URL(c.url).pathname)).toEqual(['/Users/AuthenticateByName', '/Sessions/Logout']);
    expect(mock.calls[1]?.authorization).toContain(`Token="${SECRET_TOKEN}"`);

    const dump = JSON.stringify(database.prepare('SELECT * FROM users').all())
      + JSON.stringify(database.prepare('SELECT * FROM sessions').all())
      + JSON.stringify(database.prepare('SELECT * FROM user_auth_identities').all());
    expect(dump).not.toContain(SECRET_TOKEN);
    expect(dump).not.toContain('right');
    expect(res.body).not.toContain(SECRET_TOKEN);

    const bob = AuthCompleteResponseSchema.parse((await login(server, 'bob', 'right')).json());
    expect(bob.status === 'authenticated' && bob.user.role).toBe('user');
    expect(bob.status === 'authenticated' && bob.user.subject).toBe(`jellyfin:${SERVER_ID}:${normalizeJellyfinId(BOB_ID)}`);
  });

  it('denies a disabled user and answers a wrong password with a generic 401', async () => {
    const { app: server, db: database } = await setup();
    const disabled = await login(server, 'dave', 'right');
    expect(disabled.statusCode).toBe(401);
    const wrong = await login(server, 'alice', 'wrong');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: 'Invalid username or password' });
    expect(disabled.cookies.some((c) => c.name === SESSION_COOKIE_NAME)).toBe(false);
    expect(database.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
  });

  it('still rate limits the credentials route', async () => {
    const { app: server } = await setup();
    let last = 0;
    for (let i = 0; i < 12; i += 1) {
      last = (await login(server, 'alice', 'wrong')).statusCode;
    }
    expect(last).toBe(429);
  });

  it('lists Jellyfin directory users and applies a pre-grant denial on first sign-in', async () => {
    const { app: server, db: database } = await setup();
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const admin = upsertUser(database, { plexUserId: 'root', username: 'root', email: null, thumb: null, role: 'admin' });
    const s = createSession(database, { userId: admin.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, [CSRF_HEADER_NAME]: s.csrfToken };

    const list = FeatureAccessListResponseSchema.parse(
      (await server.inject({ method: 'GET', url: '/api/admin/feature-access', headers })).json(),
    );
    const jellyfinUsers = list.users.filter((u) => u.provider === 'jellyfin');
    expect(jellyfinUsers.map((u) => u.username).sort()).toEqual(['alice', 'hidden-hal']);
    const alice = jellyfinUsers.find((u) => u.username === 'alice');
    expect(alice).toMatchObject({ subject: `jellyfin:${SERVER_ID}:${ALICE_ID}`, signedIn: false });

    const put = await server.inject({
      method: 'PUT',
      url: `/api/admin/feature-access/${encodeURIComponent(`jellyfin:${SERVER_ID}:${ALICE_ID}`)}`,
      headers,
      payload: { deniedFeatureIds: ['music'] },
    });
    expect(put.statusCode).toBe(200);

    await login(server, 'alice', 'right');
    const after = FeatureAccessListResponseSchema.parse(
      (await server.inject({ method: 'GET', url: '/api/admin/feature-access', headers })).json(),
    );
    expect(after.users.find((u) => u.subject === `jellyfin:${SERVER_ID}:${ALICE_ID}`)).toMatchObject({
      signedIn: true,
      deniedFeatureIds: ['music'],
    });
  });

  it('logs only a category when the Jellyfin logout is not confirmed, never the token or password', async () => {
    const warnings: string[] = [];
    const failing = createJellyfinClient({
      env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.20:8096' }),
      version: '1',
      fetchImpl: (async (input: string | URL | Request) => {
        const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url).pathname;
        if (path === '/Sessions/Logout') return new Response('boom', { status: 500 });
        return jsonResponse({ User: user(BOB_ID, 'bob'), AccessToken: SECRET_TOKEN, ServerId: SERVER_ID });
      }) as unknown as typeof fetch,
      logger: { warn: (obj, msg) => void warnings.push(JSON.stringify(obj) + msg) },
    });
    const provider = createJellyfinAuthProvider(failing, {
      warn: (obj, msg) => void warnings.push(JSON.stringify(obj) + msg),
    });
    const outcome = await provider.verifyCredentials?.({ username: 'bob', password: 'hunter2-pw' });
    expect(outcome?.status).toBe('ok');
    expect(warnings.length).toBeGreaterThan(0);
    const joined = warnings.join('\n');
    expect(joined).not.toContain(SECRET_TOKEN);
    expect(joined).not.toContain('hunter2-pw');
  });

  it('directory adapter returns nothing without an API key', async () => {
    const mock = createJellyfinMock();
    const keyless = createJellyfinClient({
      env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.20:8096' }),
      version: '1',
      fetchImpl: mock.fetchImpl,
    });
    expect(await createJellyfinUserDirectoryAdapter(keyless).listUsers()).toEqual([]);
    expect(mock.calls).toHaveLength(0);
  });
});

describe('Seerr matching for Jellyfin users', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    SEERR_URL: 'http://192.168.1.12:5055',
    SEERR_API_KEY: 'seerr-key',
  });

  function jellyfinUser(overrides: Partial<AuthUser> = {}): AuthUser {
    return {
      id: 5,
      plexUserId: null,
      authProvider: 'jellyfin',
      subject: `jellyfin:${SERVER_ID}:${ALICE_ID}`,
      username: 'alice',
      email: null,
      thumb: null,
      role: 'user',
      ...overrides,
    };
  }

  function seerrWith(users: unknown[]) {
    const fetchImpl = vi.fn(async (): Promise<Response> => jsonResponse({ results: users })) as unknown as typeof fetch;
    return createSeerrClient({ config, fetchImpl });
  }

  it('links by Seerr jellyfinUserId (dash-insensitive)', async () => {
    const seerr = seerrWith([
      { id: 7, plexUsername: 'alice' },
      { id: 9, jellyfinUserId: '11111111-1111-1111-1111-111111111111' },
    ]);
    const result = await seerr.ensureAccount(jellyfinUser());
    expect(result.status).toBe('linked');
  });

  it('never matches a Jellyfin user to a Seerr account by Plex username', async () => {
    const seerr = seerrWith([{ id: 7, plexUsername: 'alice' }]);
    const result = await seerr.ensureAccount(jellyfinUser());
    expect(result.status).not.toBe('linked');
  });
});
