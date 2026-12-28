import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig } from '../config.js';
import { buildApp } from '../app.js';
import { openDatabase, upsertUser } from '../db/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';
import {
  createRateLimitOptions,
  ipOnlyRateLimit,
  isRateLimitExempt,
  SIGNED_IN_MAX,
  SIGNED_OUT_MAX,
} from '../security/rateLimit.js';
import {
  createSession,
  getSessionByToken,
  peekSessionUserId,
  revokeSession,
  SESSION_COOKIE_NAME,
} from '../security/sessions.js';

const SECRET = 'rate-limit-test-secret-0123456789abcdef';
const IP_A = '10.0.0.1';
const IP_B = '10.0.0.2';

let app: FastifyInstance | undefined;
let db: Database.Database | undefined;

afterEach(async () => {
  await app?.close();
  db?.close();
  app = undefined;
  db = undefined;
});

function addUser(database: Database.Database, name: string): number {
  return upsertUser(database, {
    plexUserId: `plex-${name}`,
    username: name,
    email: null,
    thumb: null,
    role: 'user',
  }).id;
}

function addSession(database: Database.Database, userId: number): string {
  return createSession(database, { userId, ttlDays: 7 }, SECRET).rawToken;
}

async function limitedApp(): Promise<{ app: FastifyInstance; db: Database.Database }> {
  const database = openDatabase(':memory:');
  const server = Fastify({ logger: false });
  server.setErrorHandler((err, _req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status).send({ error: err instanceof Error ? err.message : 'error' });
  });
  await server.register(cookie, { secret: SECRET });
  await server.register(rateLimit, createRateLimitOptions(database, SECRET));
  server.get('/', async () => ({ ok: true }));
  server.post('/', async () => ({ ok: true }));
  server.get('/assets/app.js', async () => ({ ok: true }));
  server.get('/api/ping', async () => ({ ok: true }));
  server.get(
    '/api/signin',
    { config: { rateLimit: ipOnlyRateLimit(3, '1 minute') } },
    async () => ({ ok: true }),
  );
  server.get(
    '/api/tight',
    { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } },
    async () => ({ ok: true }),
  );
  await server.ready();
  app = server;
  db = database;
  return { app: server, db: database };
}

async function hit(
  server: FastifyInstance,
  url: string,
  ip: string,
  token?: string,
): Promise<number> {
  const res = await server.inject({
    method: 'GET',
    url,
    remoteAddress: ip,
    ...(token ? { cookies: { [SESSION_COOKIE_NAME]: token } } : {}),
  });
  return res.statusCode;
}

async function exhaust(
  server: FastifyInstance,
  url: string,
  ip: string,
  count: number,
  token?: string,
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await hit(server, url, ip, token);
  }
}

describe('rate limit keying', () => {
  it('uses the documented limits', () => {
    expect(SIGNED_IN_MAX).toBe(600);
    expect(SIGNED_OUT_MAX).toBe(120);
  });

  it('keeps two users on one IP independent', async () => {
    const { app: server, db: database } = await limitedApp();
    const a = addSession(database, addUser(database, 'a'));
    const b = addSession(database, addUser(database, 'b'));
    await exhaust(server, '/api/tight', IP_A, 4, a);
    expect(await hit(server, '/api/tight', IP_A, a)).toBe(429);
    expect(await hit(server, '/api/tight', IP_A, b)).toBe(200);
  });

  it('shares one budget for one user across two IPs', async () => {
    const { app: server, db: database } = await limitedApp();
    const a = addSession(database, addUser(database, 'a'));
    await exhaust(server, '/api/tight', IP_A, 2, a);
    await exhaust(server, '/api/tight', IP_B, 1, a);
    expect(await hit(server, '/api/tight', IP_B, a)).toBe(429);
    expect(await hit(server, '/api/tight', IP_A, a)).toBe(429);
  });

  it('shares one budget for two sessions of one user', async () => {
    const { app: server, db: database } = await limitedApp();
    const userId = addUser(database, 'a');
    const s1 = addSession(database, userId);
    const s2 = addSession(database, userId);
    await exhaust(server, '/api/tight', IP_A, 2, s1);
    await exhaust(server, '/api/tight', IP_A, 1, s2);
    expect(await hit(server, '/api/tight', IP_A, s1)).toBe(429);
    expect(await hit(server, '/api/tight', IP_A, s2)).toBe(429);
  });

  it('allows a signed-in user past 120 and refuses after 600', async () => {
    const { app: server, db: database } = await limitedApp();
    const a = addSession(database, addUser(database, 'a'));
    await exhaust(server, '/api/ping', IP_A, 599, a);
    expect(await hit(server, '/api/ping', IP_A, a)).toBe(200); // 600th
    expect(await hit(server, '/api/ping', IP_A, a)).toBe(429); // 601st
  });

  it('refuses a signed-out IP after 120', async () => {
    const { app: server } = await limitedApp();
    await exhaust(server, '/api/ping', IP_A, 120);
    expect(await hit(server, '/api/ping', IP_A)).toBe(429);
    expect(await hit(server, '/api/ping', IP_B)).toBe(200);
  });

  it('counts forged, expired and revoked cookies against the IP', async () => {
    const { app: server, db: database } = await limitedApp();
    const userId = addUser(database, 'a');
    const expired = addSession(database, userId);
    database
      .prepare('UPDATE sessions SET expires_at = ? WHERE token_hash IS NOT NULL')
      .run(new Date(Date.now() - 1000).toISOString());
    const revoked = addSession(database, userId);
    revokeSession(database, revoked, SECRET);

    for (const token of ['forged-token', expired, revoked]) {
      expect(await hit(server, '/api/tight', '10.9.9.9', token)).toBe(200);
    }
    // three requests so far from that IP; the fourth (any bad cookie) is refused
    expect(await hit(server, '/api/tight', '10.9.9.9', 'another-forged')).toBe(429);
  });

  it('is not bypassed by rotating forged cookies', async () => {
    const { app: server } = await limitedApp();
    for (let i = 0; i < SIGNED_OUT_MAX; i += 1) {
      expect(await hit(server, '/api/ping', IP_A, `forged-${i}`)).toBe(200);
    }
    expect(await hit(server, '/api/ping', IP_A, 'forged-fresh')).toBe(429);
  });

  it('keeps a signed-in user working after their IP signed-out budget is spent', async () => {
    const { app: server, db: database } = await limitedApp();
    const a = addSession(database, addUser(database, 'a'));
    await exhaust(server, '/api/ping', IP_A, 121);
    expect(await hit(server, '/api/ping', IP_A)).toBe(429);
    expect(await hit(server, '/api/ping', IP_A, a)).toBe(200);
  });

  it('counts ip-only routes by IP even with a valid session', async () => {
    const { app: server, db: database } = await limitedApp();
    const a = addSession(database, addUser(database, 'a'));
    const b = addSession(database, addUser(database, 'b'));
    await exhaust(server, '/api/signin', IP_A, 2, a);
    await exhaust(server, '/api/signin', IP_A, 1, b);
    expect(await hit(server, '/api/signin', IP_A, a)).toBe(429);
    expect(await hit(server, '/api/signin', IP_A, b)).toBe(429);
    expect(await hit(server, '/api/signin', IP_B, a)).toBe(200);
  });

  it('answers 429 with the app error shape and Retry-After', async () => {
    const { app: server } = await limitedApp();
    await exhaust(server, '/api/tight', IP_A, 3);
    const res = await server.inject({ method: 'GET', url: '/api/tight', remoteAddress: IP_A });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({
      error: expect.stringMatching(/^Too many requests\. Try again in \d+ seconds?\.$/),
    });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('exempts non-API GET/HEAD (SPA shell and static assets) even after IP budget is exhausted', async () => {
    const { app: server } = await limitedApp();
    await exhaust(server, '/api/ping', IP_A, SIGNED_OUT_MAX);
    expect(await hit(server, '/api/ping', IP_A)).toBe(429);
    expect(await hit(server, '/', IP_A)).toBe(200);
    expect(await hit(server, '/assets/app.js', IP_A)).toBe(200);
    await exhaust(server, '/', IP_A, 200);
    expect(await hit(server, '/', IP_A)).toBe(200);
  });

  it('does not exempt POST / from an exhausted IP', async () => {
    const { app: server } = await limitedApp();
    await exhaust(server, '/api/ping', IP_A, SIGNED_OUT_MAX);
    const res = await server.inject({ method: 'POST', url: '/', remoteAddress: IP_A });
    expect(res.statusCode).toBe(429);
  });
});

describe('isRateLimitExempt', () => {
  it('exempts only non-API GET and HEAD requests', () => {
    const req = (method: string, url: string) => ({ method, url }) as Parameters<typeof isRateLimitExempt>[0];
    expect(isRateLimitExempt(req('GET', '/api/x'))).toBe(false);
    expect(isRateLimitExempt(req('GET', '/api'))).toBe(false);
    expect(isRateLimitExempt(req('GET', '/api/x?y=1'))).toBe(false);
    expect(isRateLimitExempt(req('GET', '/apix'))).toBe(true);
    expect(isRateLimitExempt(req('GET', '/books?x=1'))).toBe(true);
    expect(isRateLimitExempt(req('HEAD', '/'))).toBe(true);
    expect(isRateLimitExempt(req('POST', '/books'))).toBe(false);
  });
});

describe('real app wiring', () => {
  it('counts the Plex sign-in route by IP across users with sessions', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const database = openDatabase(':memory:');
    db = database;
    const plexAuth: PlexAuthClient = {
      createPin: async () => ({
        pinId: 123,
        code: 'ABCD',
        authUrl: 'https://app.plex.tv/auth#?clientID=test&code=ABCD',
      }),
      checkPin: async () => ({ authToken: null }),
      getPlexUser: async () => ({
        plexUserId: '1',
        username: 'owner',
        email: null,
        thumb: null,
      }),
      verifyServerAccess: async () => ({ allowed: true, role: 'admin' }),
      listDirectoryUsers: async () => [],
    };
    app = await buildApp({ config, db: database, plexAuth, logger: false });
    const a = createSession(database, { userId: addUser(database, 'a'), ttlDays: 7 }, config.sessionSecret).rawToken;
    const b = createSession(database, { userId: addUser(database, 'b'), ttlDays: 7 }, config.sessionSecret).rawToken;

    const statuses: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/plex/pin',
        remoteAddress: IP_A,
        cookies: { [SESSION_COOKIE_NAME]: i % 2 === 0 ? a : b },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses).not.toContain(429);
    const next = await app.inject({
      method: 'POST',
      url: '/api/auth/plex/pin',
      remoteAddress: IP_A,
      cookies: { [SESSION_COOKIE_NAME]: a },
    });
    expect(next.statusCode).toBe(429);
  });

  it('lets a signed-in user pass 120 requests on the real app', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const database = openDatabase(':memory:');
    db = database;
    app = await buildApp({ config, db: database, logger: false });
    const token = createSession(database, { userId: addUser(database, 'a'), ttlDays: 7 }, config.sessionSecret).rawToken;
    let last = 0;
    for (let i = 0; i < 130; i += 1) {
      last = (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          remoteAddress: IP_A,
          cookies: { [SESSION_COOKIE_NAME]: token },
        })
      ).statusCode;
    }
    expect(last).toBe(200);
  });
});

describe('peekSessionUserId', () => {
  it('returns the user for a valid session and writes nothing', () => {
    const database = openDatabase(':memory:');
    db = database;
    const userId = addUser(database, 'a');
    const token = addSession(database, userId);
    const past = new Date(Date.now() - 60_000).toISOString();
    database.prepare('UPDATE sessions SET last_seen_at = ?').run(past);
    const before = database.prepare('SELECT * FROM sessions').all();

    expect(peekSessionUserId(database, token, SECRET)).toBe(userId);
    expect(peekSessionUserId(database, 'nope', SECRET)).toBeNull();
    expect(peekSessionUserId(database, token, 'wrong-secret')).toBeNull();
    expect(peekSessionUserId(database, '', SECRET)).toBeNull();
    expect(database.prepare('SELECT * FROM sessions').all()).toEqual(before);
  });

  it('returns null for an expired session without deleting it', () => {
    const database = openDatabase(':memory:');
    db = database;
    const token = addSession(database, addUser(database, 'a'));
    const later = new Date(Date.now() + 30 * 86_400_000);
    expect(peekSessionUserId(database, token, SECRET, later)).toBeNull();
    expect(database.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 });
    expect(getSessionByToken(database, token, new Date(), SECRET)).not.toBeNull();
  });
});
