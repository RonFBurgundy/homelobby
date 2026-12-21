import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createDefaultIntegrationRegistry, type IntegrationDescriptor } from '../integrations/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { listRoutes } from './helpers/routeInventory.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/route-inventory.baseline.txt', import.meta.url));

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('route inventory', () => {

  it('registers exactly the routes recorded before routes moved into integration modules', async () => {
    app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }),
      db: openDatabase(':memory:'),
      startBackgroundWorkers: false,
    });
    const expected = readFileSync(FIXTURE, 'utf8').trimEnd().split('\n');
    expect(listRoutes(app)).toEqual(expected);
  });
});

describe('integration-owned routes', () => {
  it('a fake descriptor adds /api/requests/fakeflix routes with the standard guards and no core edit', async () => {
    const integrations = createDefaultIntegrationRegistry();
    const fakeflix: IntegrationDescriptor<{ readonly greeting: string }> = {
      slug: 'fakeflix',
      name: 'Fakeflix',
      description: 'A fake second integration that owns its routes',
      categories: ['media'],
      icon: 'film',
      envKeys: [],
      capabilities: [],
      registerRoutes: (instance, { client, guards }) => {
        const greeting = client?.greeting ?? 'missing';
        instance.get('/api/requests/fakeflix/ping', { preHandler: [guards.requireAuth] }, async () => ({
          greeting,
        }));
        instance.post(
          '/api/requests/fakeflix/ping',
          { preHandler: [guards.requireAuth, guards.requireCsrf] },
          async (_request, reply) => reply.code(201).send({ greeting }),
        );
      },
      create: () => ({ provider: { greeting: 'pong' } }),
    };
    integrations.register(fakeflix);
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: '88801',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret);
    const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;
    app = await buildApp({ config, db, logger: false, integrations, startBackgroundWorkers: false });

    expect(listRoutes(app)).toEqual(
      expect.arrayContaining(['GET /api/requests/fakeflix/ping', 'POST /api/requests/fakeflix/ping']),
    );

    const anonymous = await app.inject({ method: 'GET', url: '/api/requests/fakeflix/ping' });
    expect(anonymous.statusCode).toBe(401);

    const signedIn = await app.inject({
      method: 'GET',
      url: '/api/requests/fakeflix/ping',
      headers: { cookie },
    });
    expect(signedIn.statusCode).toBe(200);
    expect(signedIn.json()).toEqual({ greeting: 'pong' });

    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/requests/fakeflix/ping',
      headers: { cookie },
    });
    expect(noCsrf.statusCode).toBe(403);

    const withCsrf = await app.inject({
      method: 'POST',
      url: '/api/requests/fakeflix/ping',
      headers: { cookie, [CSRF_HEADER_NAME]: session.csrfToken },
    });
    expect(withCsrf.statusCode).toBe(201);
  });
});
