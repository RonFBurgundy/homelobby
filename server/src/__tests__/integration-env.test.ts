import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspect } from 'node:util';
import type { FastifyInstance } from 'fastify';
import {
  ConnectionsResponseSchema,
  FeaturesResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config.js';
import { getAdminServiceBySlug } from '../db/services.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationEnv,
  parseUrlEnv,
  validateDeclaredEnv,
  type IntegrationDescriptor,
  type IntegrationEnv,
} from '../integrations/index.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../security/sessions.js';
import { createConnectionService } from '../services/connections.js';

const FAKE_URL = 'http://192.168.1.50:9000/';
const FAKE_KEY = 'fakeflix-key-8c1d9e77-secret';
const SESSION_SECRET = 'session-secret-value-1234567890';

interface FakeClient {
  readonly baseUrl: string;
  readonly key: string;
}

function fakeDescriptor(): IntegrationDescriptor<FakeClient> {
  return {
    slug: 'fakeflix',
    name: 'Fakeflix',
    description: 'Fake streaming',
    categories: ['media'],
    icon: 'film',
    envKeys: ['FAKEFLIX_URL', 'FAKEFLIX_KEY'],
    optionalEnvKeys: ['FAKEFLIX_REGION'],
    capabilities: [],
    blueprint: {
      healthProbePath: '/health',
      visibility: 'all_users',
      sortOrder: 900,
      actionLabel: 'Open',
      getUrl: (_config, env) => parseUrlEnv(env, 'FAKEFLIX_URL'),
    },
    features: [
      {
        id: 'fakeflix',
        label: 'Fakeflix',
        routePrefixes: ['/api/fakeflix'],
        isConfigured: ({ client, env }) => client !== undefined && env.isSet('FAKEFLIX_KEY'),
      },
    ],
    registerRoutes: (app, { client, guards }) => {
      app.get('/api/fakeflix/ping', { preHandler: [guards.requireAuth] }, async () => ({
        pong: client?.baseUrl ?? null,
      }));
    },
    create: ({ env }) => {
      const baseUrl = parseUrlEnv(env, 'FAKEFLIX_URL');
      return baseUrl === '' ? {} : { provider: { baseUrl, key: env.get('FAKEFLIX_KEY') } };
    },
  };
}

describe('integration-declared environment', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function boot(env: Record<string, string>, fetchMock: typeof fetch = vi.fn<typeof fetch>()) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SESSION_SECRET,
      ...env,
    });
    const db = openDatabase(':memory:');
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fakeDescriptor());
    const server = await buildApp({
      config,
      db,
      integrations,
      connectionFetch: fetchMock,
      logger: false,
      startBackgroundWorkers: false,
    });
    app = server;
    const sessionFor = (id: string, role: 'admin' | 'user') => {
      const u = upsertUser(db, {
        plexUserId: id,
        username: id,
        email: `${id}@example.com`,
        thumb: null,
        role,
      });
      const s = createSession(db, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      return { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
    };
    return { server, db, config, admin: sessionFor('admin-1', 'admin'), user: sessionFor('user-1', 'user') };
  }

  it('wires a fake integration end to end with no core edit', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const { server, db, admin, user } = await boot(
      { FAKEFLIX_URL: FAKE_URL, FAKEFLIX_KEY: FAKE_KEY },
      fetchMock,
    );

    // Connections: reachable, with the right set flags and no values.
    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/connections',
      headers: { cookie: admin.cookie },
    });
    const body = res.body;
    const item = ConnectionsResponseSchema.parse(res.json()).connections.find(
      (c) => c.slug === 'fakeflix',
    );
    expect(item).toMatchObject({
      state: 'reachable',
      env: [
        { name: 'FAKEFLIX_URL', required: true, set: true },
        { name: 'FAKEFLIX_KEY', required: true, set: true },
        { name: 'FAKEFLIX_REGION', required: false, set: false },
      ],
    });
    expect(fetchMock).toHaveBeenCalledWith('http://192.168.1.50:9000/health', expect.anything());
    expect(body).not.toContain(FAKE_KEY);
    expect(body).not.toContain('192.168.1.50');

    // Launchpad card seeded from the normalised URL.
    expect(getAdminServiceBySlug(db, 'fakeflix')?.launchUrl).toBe('http://192.168.1.50:9000');

    // Feature available and its route answers (client received the value).
    const features = FeaturesResponseSchema.parse(
      (await server.inject({ method: 'GET', url: '/api/features', headers: { cookie: user.cookie } })).json(),
    );
    expect(features.features.find((f) => f.id === 'fakeflix')?.available).toBe(true);
    const ping = await server.inject({
      method: 'GET',
      url: '/api/fakeflix/ping',
      headers: { cookie: user.cookie },
    });
    expect(ping.statusCode).toBe(200);
    expect(ping.json()).toEqual({ pong: 'http://192.168.1.50:9000' });

    // The admin switch turns the route off.
    const off = await server.inject({
      method: 'PUT',
      url: '/api/admin/features/fakeflix',
      headers: { cookie: admin.cookie, [CSRF_HEADER_NAME]: admin.csrf },
      payload: { enabled: false },
    });
    expect(off.statusCode).toBe(200);
    const blocked = await server.inject({
      method: 'GET',
      url: '/api/fakeflix/ping',
      headers: { cookie: user.cookie },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'feature_disabled' });
  });

  it('treats missing and blank values as unset', async () => {
    const { server, db, admin, user } = await boot({ FAKEFLIX_URL: '   ', FAKEFLIX_KEY: '' });
    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/connections',
      headers: { cookie: admin.cookie },
    });
    const item = ConnectionsResponseSchema.parse(res.json()).connections.find((c) => c.slug === 'fakeflix');
    expect(item?.state).toBe('not_configured');
    expect(item?.env.every((v) => !v.set)).toBe(true);
    expect(getAdminServiceBySlug(db, 'fakeflix')).toBeNull();
    const features = FeaturesResponseSchema.parse(
      (await server.inject({ method: 'GET', url: '/api/features', headers: { cookie: user.cookie } })).json(),
    );
    expect(features.features.find((f) => f.id === 'fakeflix')?.available).toBe(false);
  });

  describe('declaration enforcement', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET,
      FAKEFLIX_URL: FAKE_URL,
      FAKEFLIX_KEY: FAKE_KEY,
      SEERR_API_KEY: 'seerr-key-other',
    });

    it('reads declared names and trims', () => {
      const env = createIntegrationEnv(fakeDescriptor(), config);
      expect(env.get('FAKEFLIX_KEY')).toBe(FAKE_KEY);
      expect(env.isSet('FAKEFLIX_KEY')).toBe(true);
      expect(env.get('FAKEFLIX_REGION')).toBe('');
      expect(env.isSet('FAKEFLIX_REGION')).toBe(false);
    });

    it('refuses undeclared names, another integration\'s secret and SESSION_SECRET', () => {
      const env = createIntegrationEnv(fakeDescriptor(), config);
      for (const name of ['NOPE', 'SEERR_API_KEY', 'SESSION_SECRET']) {
        expect(() => env.get(name)).toThrow(name);
        expect(() => env.isSet(name)).toThrow(name);
      }
      let message = '';
      try {
        env.get('SEERR_API_KEY');
      } catch (err) {
        message = String(err);
      }
      expect(message).not.toContain('seerr-key-other');
    });

    it('fails startup for duplicate, cross-integration, core-owned and malformed names', () => {
      const base = fakeDescriptor();
      const withKeys = (slug: string, envKeys: string[], optionalEnvKeys: string[] = []) => ({
        ...base,
        slug,
        envKeys,
        optionalEnvKeys,
      });
      expect(() => validateDeclaredEnv([fakeDescriptor()])).not.toThrow();
      expect(() => validateDeclaredEnv([withKeys('a', ['DUP_X'], ['DUP_X'])])).toThrow(/DUP_X/);
      expect(() => validateDeclaredEnv([withKeys('a', ['SHARED_X']), withKeys('b', [], ['SHARED_X'])])).toThrow(
        /SHARED_X/,
      );
      expect(() => validateDeclaredEnv([withKeys('a', ['SESSION_SECRET'])])).toThrow(/SESSION_SECRET/);
      expect(() => validateDeclaredEnv([withKeys('a', ['DATA_DIR'])])).toThrow(/DATA_DIR/);
      expect(() => validateDeclaredEnv([withKeys('a', ['lower_case'])])).toThrow(/lower_case/);
      // A built-in integration may still declare its own schema keys.
      expect(() => validateDeclaredEnv(createDefaultIntegrationRegistry().list())).not.toThrow();
    });

    it('buildApp rejects a bad declaration at startup', async () => {
      const integrations = createDefaultIntegrationRegistry();
      integrations.register({ ...fakeDescriptor(), envKeys: ['SESSION_SECRET'] });
      await expect(
        buildApp({
          config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET }),
          db: openDatabase(':memory:'),
          integrations,
          logger: false,
          startBackgroundWorkers: false,
        }),
      ).rejects.toThrow(/SESSION_SECRET/);
    });
  });

  describe('values stay hidden', () => {
    const loaded: AppConfig = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET,
      FAKEFLIX_URL: FAKE_URL,
      FAKEFLIX_KEY: FAKE_KEY,
    });

    function expectHidden(text: string): void {
      expect(text).not.toContain(FAKE_KEY);
      expect(text).not.toContain('192.168.1.50');
    }

    it('keeps values out of config and env serialisation', () => {
      expectHidden(JSON.stringify(loaded));
      expectHidden(inspect(loaded, { depth: 10 }));
      const env: IntegrationEnv = createIntegrationEnv(fakeDescriptor(), loaded);
      expectHidden(inspect(env, { depth: 10 }));
      expectHidden(JSON.stringify(env));
      expectHidden(JSON.stringify(Object.entries(env)));
    });

    it('keeps values out of logs from URL parsing and connection probes', async () => {
      const logs: string[] = [];
      const logger = { warn: (obj: Record<string, unknown>, msg: string) => logs.push(`${msg} ${JSON.stringify(obj)}`) };
      const bad = loadConfig({ NODE_ENV: 'test', FAKEFLIX_URL: 'http://169.254.169.254/secret-path' });
      const badEnv = createIntegrationEnv(fakeDescriptor(), bad);
      expect(parseUrlEnv(badEnv, 'FAKEFLIX_URL', logger)).toBe('');
      expect(logs.length).toBe(1);
      expect(logs.join('\n')).toContain('FAKEFLIX_URL');
      expect(logs.join('\n')).not.toContain('169.254.169.254');
      expect(logs.join('\n')).not.toContain('secret-path');

      const service = createConnectionService({
        descriptors: [fakeDescriptor()],
        config: loaded,
        fetchImpl: vi.fn<typeof fetch>(async () => {
          throw new Error('connect ECONNREFUSED');
        }),
        logger,
      });
      const items = await service.list();
      expect(items[0]?.state).toBe('unreachable');
      expectHidden(logs.join('\n'));
      expectHidden(JSON.stringify(items));
    });
  });

  it('parseUrlEnv normalises trailing slashes and returns empty when unset', () => {
    const d = fakeDescriptor();
    const set = createIntegrationEnv(d, loadConfig({ FAKEFLIX_URL: 'http://192.168.1.50:9000///' }));
    expect(parseUrlEnv(set, 'FAKEFLIX_URL')).toBe('http://192.168.1.50:9000');
    expect(parseUrlEnv(createIntegrationEnv(d, loadConfig({})), 'FAKEFLIX_URL')).toBe('');
  });
});
