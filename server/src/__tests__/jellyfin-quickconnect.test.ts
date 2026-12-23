import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  AuthCompleteResponseSchema,
  AuthProvidersResponseSchema,
  AuthStartResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/index.js';
import { createJellyfinClient } from '../providers/jellyfin.js';
import {
  createJellyfinQuickConnectProvider,
  JELLYFIN_QUICK_CONNECT_PROVIDER_ID,
  type AuthProviderAdapter,
} from '../services/auth/index.js';
import { sealSecret } from '../security/secretBox.js';
import { AUTH_PENDING_COOKIE_NAME } from '../routes/auth.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';

const SERVER_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const ALICE_ID = '11111111111111111111111111111111';
const SESSION_SECRET = 'test-session-secret-0123456789abcdef';
const JF_SECRET = 'qc-jellyfin-secret-SECRET';
const JF_TOKEN = 'jf-access-token-SECRET';
const CODE = '482913';
const PROVIDER = JELLYFIN_QUICK_CONNECT_PROVIDER_ID;

interface QcState {
  enabled: boolean;
  enabledCalls: number;
  approved: boolean;
  /** Jellyfin forgot the request (expired): Connect answers 404. */
  forgotten: boolean;
  aliceDisabled: boolean;
  paths: string[];
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function createMock(state: QcState): typeof fetch {
  return vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    state.paths.push(url.pathname);
    switch (url.pathname) {
      case '/QuickConnect/Enabled':
        state.enabledCalls += 1;
        return jsonResponse(state.enabled);
      case '/QuickConnect/Initiate':
        return jsonResponse({ Code: CODE, Secret: JF_SECRET, Authenticated: false });
      case '/QuickConnect/Connect':
        if (state.forgotten || url.searchParams.get('secret') !== JF_SECRET) return new Response('gone', { status: 404 });
        return jsonResponse({ Authenticated: state.approved });
      case '/Users/AuthenticateWithQuickConnect':
        return jsonResponse({
          User: { Id: ALICE_ID, Name: 'alice', Policy: { IsAdministrator: true, IsDisabled: state.aliceDisabled } },
          AccessToken: JF_TOKEN,
          ServerId: SERVER_ID.toUpperCase(),
        });
      case '/Sessions/Logout':
        return new Response(null, { status: 204 });
      default:
        return new Response('not found', { status: 404 });
    }
  }) as unknown as typeof fetch;
}

function stubEnv(values: Record<string, string>): IntegrationEnv {
  const get = (name: string): string => values[name] ?? '';
  return { get, isSet: (name) => get(name) !== '' };
}

function newState(): QcState {
  return { enabled: true, enabledCalls: 0, approved: false, forgotten: false, aliceDisabled: false, paths: [] };
}

function clientFor(state: QcState) {
  return createJellyfinClient({
    env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.20:8096' }),
    version: '0.1.0',
    fetchImpl: createMock(state),
  });
}

/** A second, unrelated code provider: proves the routes and registry carry no Jellyfin knowledge. */
function fakeCodeProvider(): AuthProviderAdapter {
  return {
    id: 'fake-code',
    label: 'Fake Code',
    kind: 'code',
    isConfigured: () => true,
    signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
    start: async () => ({ clientRef: 'fake-ref', secret: 'fake-secret', publicData: { code: 'ABC123', expiresInSeconds: 60 } }),
    complete: async ({ secret }) =>
      secret === 'fake-secret'
        ? {
            status: 'ok',
            identity: {
              provider: 'fake-code',
              externalId: 'fake-1',
              username: 'fay',
              email: null,
              emailVerified: false,
              thumb: null,
              role: 'user',
            },
          }
        : { status: 'pending' },
  };
}

describe('Jellyfin Quick Connect sign-in', () => {
  let app: FastifyInstance;
  let db: Database.Database;
  let state: QcState;

  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network access is not allowed in tests');
    }));
    state = newState();
    db = openDatabase(':memory:');
    app = await buildApp({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SESSION_SECRET,
        PLEX_SERVER_URL: 'http://plex.local:32400',
        PLEX_SERVER_TOKEN: 'server-token',
        JELLYFIN_URL: 'http://192.168.1.20:8096',
      }),
      db,
      jellyfin: clientFor(state),
      authProviders: [fakeCodeProvider()],
      logger: false,
      startBackgroundWorkers: false,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await app.close();
    db.close();
  });

  const start = (provider = PROVIDER): Promise<LightMyRequestResponse> =>
    app.inject({ method: 'POST', url: `/api/auth/${provider}/start`, payload: {} });

  const cookieHeader = (res: LightMyRequestResponse): string => {
    const nonce = res.cookies.find((c) => c.name === AUTH_PENDING_COOKIE_NAME)?.value ?? '';
    return `${AUTH_PENDING_COOKIE_NAME}=${nonce}`;
  };

  const complete = (
    clientRef: string,
    cookie: string,
    provider = PROVIDER,
  ): Promise<LightMyRequestResponse> =>
    app.inject({
      method: 'POST',
      url: `/api/auth/${provider}/complete`,
      headers: { cookie },
      payload: { clientRef },
    });

  async function begin(): Promise<{ clientRef: string; cookie: string }> {
    const res = await start();
    expect(res.statusCode).toBe(200);
    return { clientRef: AuthStartResponseSchema.parse(res.json()).clientRef, cookie: cookieHeader(res) };
  }

  it('lists the provider as kind "code" only while Jellyfin has Quick Connect enabled', async () => {
    const on = await app.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(AuthProvidersResponseSchema.parse(on.json()).providers).toContainEqual({
      id: PROVIDER,
      label: 'Jellyfin Quick Connect',
      kind: 'code',
    });

    const offState = newState();
    offState.enabled = false;
    const offDb = openDatabase(':memory:');
    const offApp = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', JELLYFIN_URL: 'http://192.168.1.20:8096' }),
      db: offDb,
      jellyfin: clientFor(offState),
      logger: false,
      startBackgroundWorkers: false,
    });
    const off = await offApp.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(AuthProvidersResponseSchema.parse(off.json()).providers.map((p) => p.id)).not.toContain(PROVIDER);
    const blocked = await offApp.inject({ method: 'POST', url: `/api/auth/${PROVIDER}/start`, payload: {} });
    expect(blocked.statusCode).toBe(404);
    await offApp.close();
    offDb.close();
  });

  it('start returns the code and never the Jellyfin secret', async () => {
    const res = await start();
    expect(res.statusCode).toBe(200);
    const body = AuthStartResponseSchema.parse(res.json());
    expect(body.code).toBe(CODE);
    expect(body.expiresInSeconds).toBe(300);
    expect(body.authUrl).toBeUndefined();
    expect(res.body).not.toContain(JF_SECRET);
    expect(JSON.stringify(res.headers)).not.toContain(JF_SECRET);
  });

  it('polls pending, then signs in as the same Jellyfin subject as password sign-in and logs the token out', async () => {
    const { clientRef, cookie } = await begin();
    const pending = await complete(clientRef, cookie);
    expect(AuthCompleteResponseSchema.parse(pending.json())).toEqual({ status: 'pending' });

    state.approved = true;
    const done = await complete(clientRef, cookie);
    expect(done.statusCode).toBe(200);
    const parsed = AuthCompleteResponseSchema.parse(done.json());
    expect(parsed.status).toBe('authenticated');
    if (parsed.status === 'authenticated') {
      expect(parsed.user).toMatchObject({
        authProvider: 'jellyfin',
        subject: `jellyfin:${SERVER_ID}:${ALICE_ID}`,
        username: 'alice',
        role: 'admin',
      });
    }
    expect(state.paths).toContain('/Sessions/Logout');
    expect(done.body).not.toContain(JF_TOKEN);
    expect(done.body).not.toContain(JF_SECRET);
    const dump = JSON.stringify(db.prepare('SELECT * FROM sessions').all())
      + JSON.stringify(db.prepare('SELECT * FROM user_auth_identities').all());
    expect(dump).not.toContain(JF_TOKEN);
    expect(dump).not.toContain(JF_SECRET);
  });

  it('rejects a replayed complete after success and a poll without the browser cookie', async () => {
    const { clientRef, cookie } = await begin();
    state.approved = true;
    const stranger = await complete(clientRef, `${AUTH_PENDING_COOKIE_NAME}=not-the-nonce`);
    expect(stranger.statusCode).toBe(400);
    expect((await complete(clientRef, cookie)).statusCode).toBe(200);
    expect((await complete(clientRef, cookie)).statusCode).toBe(400);
  });

  it('denies a disabled Jellyfin account', async () => {
    const { clientRef, cookie } = await begin();
    state.approved = true;
    state.aliceDisabled = true;
    const res = await complete(clientRef, cookie);
    expect(res.statusCode).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
  });

  it('denies once the code is older than Jellyfin keeps it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const { clientRef, cookie } = await begin();
    vi.setSystemTime(new Date('2026-12-01T10:05:01Z'));
    state.approved = true;
    const res = await complete(clientRef, cookie);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: expect.stringContaining('expired') });
    expect((await complete(clientRef, cookie)).statusCode).toBe(400);
  });

  it('keeps answering pending while Jellyfin no longer knows the secret, until the code ages out', async () => {
    const { clientRef, cookie } = await begin();
    state.forgotten = true;
    const res = await complete(clientRef, cookie);
    expect(AuthCompleteResponseSchema.parse(res.json())).toEqual({ status: 'pending' });
  });

  it('asks for the authenticator code when the account has TOTP', async () => {
    const { clientRef, cookie } = await begin();
    state.approved = true;
    const first = AuthCompleteResponseSchema.parse((await complete(clientRef, cookie)).json());
    expect(first.status).toBe('authenticated');
    const userId = (db.prepare('SELECT id FROM users').get() as { id: number }).id;
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO user_totp (user_id, secret_enc, enabled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(userId, sealSecret('JBSWY3DPEHPK3PXP', SESSION_SECRET, 'totp-secret'), now, now, now);

    const again = await begin();
    const res = await complete(again.clientRef, again.cookie);
    expect(AuthCompleteResponseSchema.parse(res.json())).toEqual({ status: 'mfa_required' });
    expect(res.cookies.some((c) => c.name === 'homelobby_session')).toBe(false);
  });

  it('serves a second, unrelated code provider through the same generic routes', async () => {
    const providers = AuthProvidersResponseSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/auth/providers' })).json(),
    );
    expect(providers.providers).toContainEqual({ id: 'fake-code', label: 'Fake Code', kind: 'code' });
    const started = await start('fake-code');
    expect(AuthStartResponseSchema.parse(started.json())).toMatchObject({ clientRef: 'fake-ref', code: 'ABC123' });
    const done = await complete('fake-ref', cookieHeader(started), 'fake-code');
    expect(AuthCompleteResponseSchema.parse(done.json()).status).toBe('authenticated');
  });

  it('does not allow the credentials route for a code provider', async () => {
    await start();
    const res = await app.inject({
      method: 'POST',
      url: `/api/auth/${PROVIDER}/credentials`,
      payload: { username: 'a', password: 'b' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('Jellyfin Quick Connect availability cache', () => {
  it('probes Jellyfin at most once per five minutes and treats a failed probe as disabled', async () => {
    const state = newState();
    let clock = 1_000_000;
    const provider = createJellyfinQuickConnectProvider(clientFor(state), { now: () => clock });
    expect(provider.isConfigured()).toBe(false);
    await provider.refresh?.();
    await provider.refresh?.();
    expect(provider.isConfigured()).toBe(true);
    expect(state.enabledCalls).toBe(1);

    state.enabled = false;
    clock += 4 * 60 * 1000;
    await provider.refresh?.();
    expect(provider.isConfigured()).toBe(true);
    clock += 61 * 1000;
    await provider.refresh?.();
    expect(provider.isConfigured()).toBe(false);
    expect(state.enabledCalls).toBe(2);
  });
});
