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
import { createEmbyClient, embyExternalId, type EmbyClient } from '../providers/emby.js';
import { createJellyfinClient } from '../providers/jellyfin.js';
import { createSeerrClient } from '../providers/seerr.js';
import { createEmbyAuthProvider, EMBY_INVALID_MESSAGE } from '../services/auth/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import { createEmbyUserDirectoryAdapter } from '../services/userDirectory/index.js';

const SERVER_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const ALICE_ID = '11111111111111111111111111111111';
const BOB_ID = '22222222222222222222222222222222';
const SECRET_TOKEN = 'emby-access-token-SECRET';
const PW = 'right-pw';

interface Recorded {
  readonly method: string;
  readonly url: string;
  readonly authorization: string;
  readonly token: string;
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
  return {
    Id: id,
    Name: name,
    Path: '/srv/secret/path',
    ConnectUserName: 'secret@example.com',
    Policy: { IsAdministrator: false, IsDisabled: false, IsHidden: false, ...policy },
  };
}

function createEmbyMock(): Mock {
  const calls: Recorded[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({
      method: init?.method ?? 'GET',
      url,
      authorization: headers.get('x-emby-authorization') ?? '',
      token: headers.get('x-emby-token') ?? '',
      body,
    });
    const path = new URL(url).pathname;
    if (path === '/emby/Users/AuthenticateByName') {
      const { Username, Pw } = JSON.parse(body) as { Username: string; Pw: string };
      if (Pw !== PW) return new Response('bad', { status: 401 });
      const table: Record<string, Record<string, unknown>> = {
        alice: user(ALICE_ID, 'alice', { IsAdministrator: true }),
        bob: user(BOB_ID, 'bob'),
        dave: user('44444444444444444444444444444444', 'dave', { IsDisabled: true }),
      };
      const found = table[Username];
      if (!found) return new Response('bad', { status: 401 });
      return jsonResponse({ User: found, AccessToken: SECRET_TOKEN, ServerId: SERVER_ID.toUpperCase(), SessionInfo: { Id: 'x' } });
    }
    if (path === '/emby/Sessions/Logout') return new Response(null, { status: 204 });
    if (path === '/emby/System/Info/Public') return jsonResponse({ Id: SERVER_ID, ServerName: 'Den', Version: '4.10.3.0', LocalAddresses: [] });
    if (path === '/emby/Users') {
      return jsonResponse([
        user(ALICE_ID, 'alice', { IsAdministrator: true }),
        user('33333333333333333333333333333333', 'hidden-hal', { IsHidden: true }),
        user('44444444444444444444444444444444', 'dave', { IsDisabled: true }),
        { Name: 'malformed' },
      ]);
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function stubEnv(values: Record<string, string>): IntegrationEnv {
  const get = (name: string): string => values[name] ?? '';
  return { get, isSet: (name) => get(name) !== '' };
}

function clientFor(mock: Mock, values: Record<string, string> = {}): EmbyClient {
  return createEmbyClient({
    env: stubEnv({ EMBY_URL: 'http://192.168.1.21:8096/', EMBY_API_KEY: 'emby-dashboard-key', ...values }),
    version: '0.1.0',
    fetchImpl: mock.fetchImpl,
  });
}

describe('Emby client', () => {
  it('sends the MediaBrowser header in X-Emby-Authorization, no Token for login, URL-encoded values', async () => {
    const mock = createEmbyMock();
    await clientFor(mock).authenticateByName('alice', PW);
    const call = mock.calls[0];
    expect(call?.method).toBe('POST');
    expect(call?.url).toBe('http://192.168.1.21:8096/emby/Users/AuthenticateByName');
    expect(call?.authorization).toMatch(
      /^MediaBrowser Client="HomeLobby", Device="HomeLobby", DeviceId="homelobby-[0-9a-f]{16}", Version="0\.1\.0"$/,
    );
    expect(call?.authorization).not.toContain('Token=');
    expect(call?.token).toBe('');
    expect(JSON.parse(call?.body ?? '{}')).toEqual({ Username: 'alice', Pw: PW });
  });

  it('uses a per-user device id and sends the user token only for logout, via X-Emby-Token', async () => {
    const mock = createEmbyMock();
    const client = clientFor(mock);
    await client.authenticateByName('alice', PW);
    await client.authenticateByName('bob', PW);
    const [a, b] = mock.calls;
    expect(a?.authorization).not.toBe(b?.authorization);
    expect(await client.logoutSession('user-token', 'alice')).toBe(true);
    const logout = mock.calls[2];
    expect(logout?.url).toBe('http://192.168.1.21:8096/emby/Sessions/Logout');
    expect(logout?.token).toBe('user-token');
    expect(logout?.authorization).toBe(a?.authorization);
  });

  it('returns invalid on 401 and throws on other failures', async () => {
    const mock = createEmbyMock();
    expect(await clientFor(mock).authenticateByName('alice', 'wrong')).toEqual({ status: 'invalid' });
    const broken = createEmbyClient({
      env: stubEnv({ EMBY_URL: 'http://192.168.1.21:8096' }),
      version: '0.1.0',
      fetchImpl: (async () => new Response('x', { status: 500 })) as unknown as typeof fetch,
    });
    await expect(broken.authenticateByName('a', 'b')).rejects.toThrow(/500/);
  });

  it('lists users with the API key header, whitelisting fields and skipping malformed entries', async () => {
    const mock = createEmbyMock();
    const users = await clientFor(mock).listUsers();
    expect(users.map((u) => u.name)).toEqual(['alice', 'hidden-hal', 'dave']);
    expect(JSON.stringify(users)).not.toContain('/srv/secret');
    expect(JSON.stringify(users)).not.toContain('secret@example.com');
    expect(mock.calls[0]?.token).toBe('emby-dashboard-key');
    expect(mock.calls[0]?.url).not.toContain('emby-dashboard-key');
    const keyless = createEmbyClient({ env: stubEnv({ EMBY_URL: 'http://192.168.1.21:8096' }), version: '1', fetchImpl: mock.fetchImpl });
    expect(await keyless.listUsers()).toEqual([]);
  });

  it('reads public system info', async () => {
    const mock = createEmbyMock();
    expect(await clientFor(mock).getSystemInfo()).toEqual({ serverId: SERVER_ID, serverName: 'Den', version: '4.10.3.0' });
  });

  it('rejects an SSRF-unsafe base URL before any request', async () => {
    const mock = createEmbyMock();
    const client = clientFor(mock, { EMBY_URL: 'http://169.254.169.254' });
    await expect(client.authenticateByName('a', 'b')).rejects.toThrow(/Invalid EMBY_URL/);
    expect(mock.calls).toHaveLength(0);
  });

  it('builds the identity key from normalized ids', () => {
    expect(embyExternalId('AAAA-bbbb', 'CC-dd')).toBe('aaaabbbb:ccdd');
  });
});

describe('Emby sign-in and directory', () => {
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
    const mock = createEmbyMock();
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://plex.local:32400',
      PLEX_SERVER_TOKEN: 'server-token',
      ...(configured ? { EMBY_URL: 'http://192.168.1.21:8096', EMBY_API_KEY: 'emby-dashboard-key' } : {}),
    });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
      ...(configured ? { emby: clientFor(mock) } : {}),
      logger: false,
      startBackgroundWorkers: false,
    });
    return { app, db, mock };
  }

  const login = (server: FastifyInstance, username: string, password: string) =>
    server.inject({ method: 'POST', url: '/api/auth/emby/credentials', payload: { username, password } });

  it('lists Emby as a credentials provider only when configured', async () => {
    const on = await setup(true);
    const res = await on.app.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(AuthProvidersResponseSchema.parse(res.json()).providers).toContainEqual({
      id: 'emby',
      label: 'Emby',
      kind: 'credentials',
    });
    await app?.close();
    db?.close();
    const off = await setup(false);
    const offRes = await off.app.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(AuthProvidersResponseSchema.parse(offRes.json()).providers.map((p) => p.id)).toEqual(['plex']);
    expect((await login(off.app, 'alice', PW)).statusCode).toBe(404);
  });

  it('creates a user with an emby subject, maps admin, logs the Emby session out and never leaks the token', async () => {
    const { app: server, mock, db: database } = await setup();
    const res = await login(server, 'alice', PW);
    expect(res.statusCode).toBe(200);
    const parsed = AuthCompleteResponseSchema.parse(res.json());
    expect(parsed.status).toBe('authenticated');
    if (parsed.status === 'authenticated') {
      expect(parsed.user).toMatchObject({
        authProvider: 'emby',
        subject: `emby:${SERVER_ID}:${ALICE_ID}`,
        plexUserId: null,
        username: 'alice',
        email: null,
        role: 'admin',
      });
    }
    expect(res.cookies.some((c) => c.name === SESSION_COOKIE_NAME)).toBe(true);

    expect(mock.calls.map((c) => new URL(c.url).pathname)).toEqual([
      '/emby/Users/AuthenticateByName',
      '/emby/Sessions/Logout',
    ]);
    expect(mock.calls[1]?.token).toBe(SECRET_TOKEN);

    const dump = JSON.stringify(database.prepare('SELECT * FROM users').all())
      + JSON.stringify(database.prepare('SELECT * FROM sessions').all())
      + JSON.stringify(database.prepare('SELECT * FROM user_auth_identities').all());
    expect(dump).not.toContain(SECRET_TOKEN);
    expect(dump).not.toContain(PW);
    expect(res.body).not.toContain(SECRET_TOKEN);

    const bob = AuthCompleteResponseSchema.parse((await login(server, 'bob', PW)).json());
    expect(bob.status === 'authenticated' && bob.user.role).toBe('user');
    expect(bob.status === 'authenticated' && bob.user.subject).toBe(`emby:${SERVER_ID}:${BOB_ID}`);
  });

  it('denies a disabled user, and answers a wrong password with the Emby Connect hint and no session', async () => {
    const { app: server, db: database } = await setup();
    const disabled = await login(server, 'dave', PW);
    expect(disabled.statusCode).toBe(401);
    const wrong = await login(server, 'alice', 'wrong');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: EMBY_INVALID_MESSAGE });
    expect(EMBY_INVALID_MESSAGE).toContain('local Emby password');
    expect(disabled.json()).toEqual({ error: 'Invalid username or password' });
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

  it('lists Emby directory users and applies a pre-grant denial on first sign-in', async () => {
    const { app: server, db: database } = await setup();
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const admin = upsertUser(database, { plexUserId: 'root', username: 'root', email: null, thumb: null, role: 'admin' });
    const s = createSession(database, { userId: admin.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, [CSRF_HEADER_NAME]: s.csrfToken };

    const list = FeatureAccessListResponseSchema.parse(
      (await server.inject({ method: 'GET', url: '/api/admin/feature-access', headers })).json(),
    );
    const embyUsers = list.users.filter((u) => u.provider === 'emby');
    expect(embyUsers.map((u) => u.username).sort()).toEqual(['alice', 'hidden-hal']);
    expect(embyUsers.find((u) => u.username === 'alice')).toMatchObject({
      subject: `emby:${SERVER_ID}:${ALICE_ID}`,
      signedIn: false,
    });

    const put = await server.inject({
      method: 'PUT',
      url: `/api/admin/feature-access/${encodeURIComponent(`emby:${SERVER_ID}:${ALICE_ID}`)}`,
      headers,
      payload: { deniedFeatureIds: ['music'] },
    });
    expect(put.statusCode).toBe(200);

    await login(server, 'alice', PW);
    const after = FeatureAccessListResponseSchema.parse(
      (await server.inject({ method: 'GET', url: '/api/admin/feature-access', headers })).json(),
    );
    expect(after.users.find((u) => u.subject === `emby:${SERVER_ID}:${ALICE_ID}`)).toMatchObject({
      signedIn: true,
      deniedFeatureIds: ['music'],
    });
  });

  it('logs only a category when the Emby logout is not confirmed, never the token or password', async () => {
    const warnings: string[] = [];
    const failing = createEmbyClient({
      env: stubEnv({ EMBY_URL: 'http://192.168.1.21:8096' }),
      version: '1',
      fetchImpl: (async (input: string | URL | Request) => {
        const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url).pathname;
        if (path === '/emby/Sessions/Logout') return new Response('boom', { status: 500 });
        return jsonResponse({ User: user(BOB_ID, 'bob'), AccessToken: SECRET_TOKEN, ServerId: SERVER_ID });
      }) as unknown as typeof fetch,
      logger: { warn: (obj, msg) => void warnings.push(JSON.stringify(obj) + msg) },
    });
    const provider = createEmbyAuthProvider(failing, {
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
    const mock = createEmbyMock();
    const keyless = createEmbyClient({
      env: stubEnv({ EMBY_URL: 'http://192.168.1.21:8096' }),
      version: '1',
      fetchImpl: mock.fetchImpl,
    });
    expect(await createEmbyUserDirectoryAdapter(keyless).listUsers()).toEqual([]);
    expect(mock.calls).toHaveLength(0);
  });

  it('with Jellyfin and Emby both configured lists both providers and keeps the subjects distinct', async () => {
    const embyMock = createEmbyMock();
    const jfCalls: string[] = [];
    const jellyfin = createJellyfinClient({
      env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.20:8096', JELLYFIN_API_KEY: 'jf-key' }),
      version: '1',
      fetchImpl: (async (input: string | URL | Request) => {
        const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url).pathname;
        jfCalls.push(path);
        if (path === '/Users/AuthenticateByName') {
          return jsonResponse({ User: user(ALICE_ID, 'alice', { IsAdministrator: true }), AccessToken: 'jf-token', ServerId: 'f'.repeat(32) });
        }
        return new Response(null, { status: 204 });
      }) as unknown as typeof fetch,
    });
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://plex.local:32400',
      PLEX_SERVER_TOKEN: 'server-token',
      JELLYFIN_URL: 'http://192.168.1.20:8096',
      EMBY_URL: 'http://192.168.1.21:8096',
    });
    db = openDatabase(':memory:');
    app = await buildApp({ config, db, jellyfin, emby: clientFor(embyMock), logger: false, startBackgroundWorkers: false });

    const providers = AuthProvidersResponseSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/auth/providers' })).json(),
    ).providers.map((p) => p.id);
    expect(providers).toEqual(['plex', 'jellyfin', 'emby']);

    const viaJellyfin = AuthCompleteResponseSchema.parse(
      (await app.inject({ method: 'POST', url: '/api/auth/jellyfin/credentials', payload: { username: 'alice', password: PW } })).json(),
    );
    const viaEmby = AuthCompleteResponseSchema.parse((await login(app, 'alice', PW)).json());
    expect(viaJellyfin.status === 'authenticated' && viaJellyfin.user.subject).toBe(`jellyfin:${'f'.repeat(32)}:${ALICE_ID}`);
    expect(viaEmby.status === 'authenticated' && viaEmby.user.subject).toBe(`emby:${SERVER_ID}:${ALICE_ID}`);
    const rows = db.prepare('SELECT auth_provider, subject FROM users ORDER BY id').all() as Array<{ auth_provider: string; subject: string }>;
    expect(rows.map((r) => r.auth_provider)).toEqual(['jellyfin', 'emby']);
    expect(new Set(rows.map((r) => r.subject)).size).toBe(2);
    expect(embyMock.calls.every((c) => new URL(c.url).pathname.startsWith('/emby/'))).toBe(true);
  });
});

describe('Seerr matching for Emby users', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    SEERR_URL: 'http://192.168.1.12:5055',
    SEERR_API_KEY: 'seerr-key',
  });

  function embyUser(overrides: Partial<AuthUser> = {}): AuthUser {
    return {
      id: 5,
      plexUserId: null,
      authProvider: 'emby',
      subject: `emby:${SERVER_ID}:${ALICE_ID}`,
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

  it('links by the Seerr user id field that holds Emby ids (dash-insensitive)', async () => {
    const seerr = seerrWith([
      { id: 7, plexUsername: 'alice' },
      { id: 9, jellyfinUserId: '11111111-1111-1111-1111-111111111111' },
    ]);
    expect((await seerr.ensureAccount(embyUser())).status).toBe('linked');
  });

  it('never matches an Emby user to a Seerr account by name', async () => {
    const seerr = seerrWith([{ id: 7, plexUsername: 'alice', username: 'alice' }]);
    expect((await seerr.ensureAccount(embyUser())).status).not.toBe('linked');
  });
});
