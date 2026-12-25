import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AuthProvidersResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/index.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import type { AuthProviderAdapter } from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const ENV = {
  NODE_ENV: 'test',
  COOKIE_SECURE: 'false',
  PLEX_SERVER_URL: 'http://plex.local:32400',
  PLEX_SERVER_TOKEN: 'server-token',
} as const;

const plexAuth: PlexAuthClient = {
  createPin: async () => ({ pinId: 1, code: 'ABCD', authUrl: 'https://app.plex.tv/auth#?code=ABCD' }),
  checkPin: async () => ({ authToken: null }),
  getPlexUser: async () => ({ plexUserId: '1', username: 'p', email: null, thumb: null }),
  verifyServerAccess: async () => ({ allowed: false, role: 'user' }),
  listDirectoryUsers: async () => [],
};

function fakeIdpDescriptor(onSignIn: AuthProviderAdapter['onSignIn']): IntegrationDescriptor {
  return {
    slug: 'fake-idp',
    name: 'Fake IdP',
    description: 'Test sign-in provider',
    categories: [],
    icon: 'tv',
    envKeys: [],
    capabilities: [],
    register: {
      authProviders: (registry) =>
        registry.register({
          id: 'fake-idp',
          label: 'Fake IdP',
          kind: 'credentials',
          isConfigured: () => true,
          signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
          ...(onSignIn ? { onSignIn } : {}),
          async verifyCredentials() {
            return {
              status: 'ok',
              identity: {
                provider: 'fake-idp',
                externalId: 'idp-1',
                username: 'Dana',
                email: null,
                emailVerified: false,
                thumb: null,
                role: 'user',
              },
            };
          },
        }),
    },
    create: () => ({}),
  };
}

describe('sign-in providers registered by integration descriptors', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(
    onSignIn: AuthProviderAdapter['onSignIn'],
    extra: readonly AuthProviderAdapter[] = [],
  ): Promise<FastifyInstance> {
    db = openDatabase(':memory:');
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fakeIdpDescriptor(onSignIn));
    app = await buildApp({
      config: loadConfig({ ...ENV }),
      db,
      plexAuth,
      integrations,
      authProviders: extra,
      logger: false,
      startBackgroundWorkers: false,
    });
    return app;
  }

  it('lists a descriptor-registered provider after the built-ins and before test extras', async () => {
    const extra: AuthProviderAdapter = {
      id: 'extra-idp',
      label: 'Extra',
      kind: 'credentials',
      isConfigured: () => true,
      signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
    };
    const server = await setup(undefined, [extra]);
    const res = await server.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(AuthProvidersResponseSchema.parse(res.json()).providers.map((p) => p.id)).toEqual([
      'plex',
      'fake-idp',
      'extra-idp',
    ]);
  });

  it('calls the signing-in provider adapter onSignIn once', async () => {
    const onSignIn = vi.fn();
    const server = await setup(onSignIn);
    const res = await server.inject({
      method: 'POST',
      url: '/api/auth/fake-idp/credentials',
      payload: { username: 'dana', password: 'correct-horse' },
    });
    expect(res.statusCode).toBe(200);
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(onSignIn.mock.calls[0]?.[0]).toMatchObject({ authProvider: 'fake-idp', username: 'Dana' });
  });
});
