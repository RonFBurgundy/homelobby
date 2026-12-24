import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/index.js';
import { setSessionCookie } from '../security/sessions.js';

const PUBLIC = 'https://home.example.com';
const LAN = 'http://192.168.1.10:3010';

const prodEnv = {
  NODE_ENV: 'production',
  SESSION_SECRET: 'a-production-secret-of-sufficient-length',
  APP_ORIGIN: PUBLIC,
  COOKIE_DOMAIN: '.example.com',
  ADDITIONAL_ORIGINS: LAN,
};

describe('ADDITIONAL_ORIGINS config', () => {
  it('parses, normalizes, dedupes and excludes APP_ORIGIN', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      APP_ORIGIN: PUBLIC,
      ADDITIONAL_ORIGINS: ` ${LAN}/ , http://192.168.1.10:3010, ${PUBLIC}, https://nas.local `,
    });
    expect(config.additionalOrigins).toEqual([LAN, 'https://nas.local']);
  });

  it('defaults to an empty list', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).additionalOrigins).toEqual([]);
    expect(loadConfig({ NODE_ENV: 'test', ADDITIONAL_ORIGINS: '' }).additionalOrigins).toEqual([]);
  });

  it.each(['http://192.168.1.10/app', 'http://user:pw@192.168.1.10', 'ftp://192.168.1.10', 'nope', 'http://a.local/?x=1'])(
    'rejects %s',
    (bad) => {
      expect(() => loadConfig({ NODE_ENV: 'test', ADDITIONAL_ORIGINS: bad })).toThrow(
        /ADDITIONAL_ORIGINS/,
      );
    },
  );
});

describe('additional origins at runtime', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  async function build(env: Record<string, string>): Promise<FastifyInstance> {
    const config = loadConfig(env);
    const built = await buildApp({
      config,
      logger: false,
      db: openDatabase(':memory:'),
      startBackgroundWorkers: false,
    });
    built.post('/__login', async (request, reply) => {
      setSessionCookie(request, reply, 'raw-token', config);
      return { ok: true };
    });
    built.get('/__ping', async () => ({ ok: true }));
    app = built;
    return built;
  }

  it('allows a configured origin and blocks an unconfigured one', async () => {
    const server = await build(prodEnv);
    const allowed = await server.inject({
      method: 'POST',
      url: '/api/__nothing',
      headers: { origin: LAN, host: '192.168.1.10:3010' },
    });
    expect(allowed.statusCode).not.toBe(403);
    const publicOk = await server.inject({
      method: 'POST',
      url: '/api/__nothing',
      headers: { origin: PUBLIC, host: 'home.example.com' },
    });
    expect(publicOk.statusCode).not.toBe(403);
    const blocked = await server.inject({
      method: 'POST',
      url: '/api/__nothing',
      headers: { origin: 'http://192.168.1.99:3010' },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toEqual({ error: 'Cross-origin request blocked' });
  });

  it('keeps the public host Secure with a domain and HSTS, and the LAN host plain and host-only', async () => {
    const server = await build(prodEnv);
    const pub = await server.inject({
      method: 'POST',
      url: '/__login',
      headers: { host: 'home.example.com' },
    });
    const pubCookie = String(pub.headers['set-cookie']);
    expect(pubCookie).toMatch(/Secure/);
    expect(pubCookie).toMatch(/Domain=\.example\.com/);
    expect(pub.headers['strict-transport-security']).toContain('max-age=15552000');

    const lan = await server.inject({
      method: 'POST',
      url: '/__login',
      headers: { host: '192.168.1.10:3010' },
    });
    const lanCookie = String(lan.headers['set-cookie']);
    expect(lanCookie).not.toMatch(/Secure/);
    expect(lanCookie).not.toMatch(/Domain=/);
    expect(lan.headers['strict-transport-security']).toBeUndefined();

    const lanGet = await server.inject({
      method: 'GET',
      url: '/__ping',
      headers: { host: '192.168.1.10:3010' },
    });
    expect(lanGet.headers['strict-transport-security']).toBeUndefined();
    const pubGet = await server.inject({
      method: 'GET',
      url: '/__ping',
      headers: { host: 'home.example.com' },
    });
    expect(pubGet.headers['strict-transport-security']).toBeDefined();
  });

  it('honors an explicit COOKIE_SECURE=true on both hosts', async () => {
    const server = await build({ ...prodEnv, COOKIE_SECURE: 'true' });
    for (const host of ['home.example.com', '192.168.1.10:3010']) {
      const res = await server.inject({ method: 'POST', url: '/__login', headers: { host } });
      expect(String(res.headers['set-cookie'])).toMatch(/Secure/);
    }
  });

  it('matches the public host including its port', async () => {
    const server = await build({ ...prodEnv, APP_ORIGIN: 'https://home.example.com:8443' });
    const pub = await server.inject({
      method: 'POST',
      url: '/__login',
      headers: { host: 'home.example.com:8443' },
    });
    const cookie = String(pub.headers['set-cookie']);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/Domain=\.example\.com/);
    expect(pub.headers['strict-transport-security']).toBeDefined();

    const noPort = await server.inject({
      method: 'POST',
      url: '/__login',
      headers: { host: 'home.example.com' },
    });
    expect(String(noPort.headers['set-cookie'])).not.toMatch(/Domain=/);
    expect(noPort.headers['strict-transport-security']).toBeUndefined();
  });

  it('treats an explicit default port as the public host', async () => {
    const server = await build(prodEnv);
    const res = await server.inject({
      method: 'POST',
      url: '/__login',
      headers: { host: 'home.example.com:443' },
    });
    expect(String(res.headers['set-cookie'])).toMatch(/Domain=\.example\.com/);
    expect(res.headers['strict-transport-security']).toBeDefined();
  });
});
