import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { AuthProvidersResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

/** A Plex client that fails loudly: an install without Plex must never call it. */
function forbiddenPlexAuth(): PlexAuthClient & { readonly calls: () => number } {
  let calls = 0;
  const fail = (): never => {
    calls += 1;
    throw new Error('Plex client must not be used when Plex is not configured');
  };
  return {
    createPin: async () => fail(),
    checkPin: async () => fail(),
    getPlexUser: async () => fail(),
    verifyServerAccess: async () => fail(),
    listDirectoryUsers: async () => fail(),
    calls: () => calls,
  };
}

describe('an install without Plex', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(plexAuth?: PlexAuthClient): Promise<FastifyInstance> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    expect(config.plexServerUrl).toBe('');
    expect(config.plexServerToken).toBe('');
    app = await buildApp({
      config,
      db: openDatabase(':memory:'),
      logger: false,
      ...(plexAuth ? { plexAuth } : {}),
    });
    return app;
  }

  it('starts without throwing and lists no Plex provider', async () => {
    const server = await start();
    const res = await server.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(res.statusCode).toBe(200);
    const body = AuthProvidersResponseSchema.parse(res.json());
    expect(body.providers.map((p) => p.id)).not.toContain('plex');
  });

  it('answers the legacy Plex pin endpoint with a clean 404 and never calls Plex', async () => {
    const plexAuth = forbiddenPlexAuth();
    const server = await start(plexAuth);
    const res = await server.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    expect(res.statusCode).toBe(404);
    expect(plexAuth.calls()).toBe(0);
  });

  it('answers the legacy Plex poll endpoint with a clean 404 (400 for a malformed body)', async () => {
    const plexAuth = forbiddenPlexAuth();
    const server = await start(plexAuth);
    const ok = await server.inject({ method: 'POST', url: '/api/auth/plex/poll', payload: { pinId: 5 } });
    expect(ok.statusCode).toBe(404);
    const bad = await server.inject({ method: 'POST', url: '/api/auth/plex/poll', payload: { nope: true } });
    expect(bad.statusCode).toBe(400);
    expect(plexAuth.calls()).toBe(0);
  });

  it('refuses the generic start route for plex without a 500', async () => {
    const plexAuth = forbiddenPlexAuth();
    const server = await start(plexAuth);
    const res = await server.inject({ method: 'POST', url: '/api/auth/plex/start' });
    expect(res.statusCode).toBe(404);
    expect(plexAuth.calls()).toBe(0);
  });

  it('serves the signed-out session probe and public status without a 5xx', async () => {
    const server = await start();
    const me = await server.inject({ method: 'GET', url: '/api/auth/me' });
    expect(me.statusCode).toBeLessThan(500);
    const health = await server.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBeLessThan(500);
  });
});

