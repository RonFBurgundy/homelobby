import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { AdminUserDirectoryResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createPlexAuthClient } from '../services/plexAuth.js';
import {
  createPlexUserDirectoryAdapter,
  createUserDirectory,
  type UserDirectoryAdapter,
} from '../services/userDirectory/index.js';

const SHARED_SERVERS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<MediaContainer size="4">
  <SharedServer id="1" userID="201" username="bob" email="bob@example.com" thumb="https://plex.tv/users/bob/avatar?c=1&amp;size=64" acceptedAt="1700000001" />
  <SharedServer id="2" userID="202" title="carol" email="" thumb="" acceptedAt="1700000002" />
  <SharedServer id="3" userID="203" username="pending-user" email="pending@example.com" acceptedAt="" />
  <SharedServer id="4" userID="204" username="bad-date" email="bad@example.com" acceptedAt="not-a-number" />
  <SharedServer id="5" userID="100" username="owner-dup" email="owner@example.com" acceptedAt="1700000000" />
</MediaContainer>`;

function createMockPlexFetch(): typeof fetch {
  return vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://plex.tv/api/v2/user') {
      return new Response(
        JSON.stringify({
          id: 100,
          username: 'alice-owner',
          email: 'alice@example.com',
          thumb: 'https://plex.tv/users/alice/avatar.png',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://plex.tv/api/servers/machine-xyz/shared_servers') {
      return new Response(SHARED_SERVERS_XML, {
        status: 200,
        headers: { 'Content-Type': 'application/xml' },
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as unknown as typeof fetch;
}

function createTestConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    PLEX_SERVER_TOKEN: 'secret-plex-server-token',
    PLEX_MACHINE_ID: 'machine-xyz',
  });
}

describe('user directory capability', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('lists owner and accepted shared users from Plex XML while filtering invalid entries', async () => {
    const plexAuth = createPlexAuthClient(createTestConfig(), createMockPlexFetch());
    const users = await plexAuth.listDirectoryUsers();

    expect(users).toEqual([
      {
        plexUserId: '100',
        username: 'alice-owner',
        email: 'alice@example.com',
        thumb: 'https://plex.tv/users/alice/avatar.png',
      },
      {
        plexUserId: '201',
        username: 'bob',
        email: 'bob@example.com',
        thumb: 'https://plex.tv/users/bob/avatar?c=1&size=64',
      },
      {
        plexUserId: '202',
        username: 'carol',
        email: null,
        thumb: null,
      },
    ]);
  });

  it('rejects duplicate adapter sources and fans out listUsers() across adapters', async () => {
    const plexAuth = createPlexAuthClient(createTestConfig(), createMockPlexFetch());
    const plexAdapter = createPlexUserDirectoryAdapter(plexAuth);
    const fakeAdapter: UserDirectoryAdapter = {
      source: 'fake-idp',
      listUsers: async () => [
        {
          externalId: 'fake-1',
          username: 'dave',
          email: 'dave@example.com',
          thumb: null,
          source: 'fake-idp',
        },
      ],
    };

    const directory = createUserDirectory([plexAdapter]);
    expect(() => directory.register(plexAdapter)).toThrow(/Duplicate user directory source: plex/);

    directory.register(fakeAdapter);
    const users = await directory.listUsers();

    expect(users.map((u) => ({ externalId: u.externalId, source: u.source }))).toEqual([
      { externalId: '100', source: 'plex' },
      { externalId: '201', source: 'plex' },
      { externalId: '202', source: 'plex' },
      { externalId: 'fake-1', source: 'fake-idp' },
    ]);
  });

  it('GET /api/admin/users/directory joins directory entries with signed-in DB users and enforces admin auth', async () => {
    const config = createTestConfig();
    const db = openDatabase(':memory:');
    const plexAuth = createPlexAuthClient(config, createMockPlexFetch());
    const fakeAdapter: UserDirectoryAdapter = {
      source: 'fake-idp',
      listUsers: async () => [
        {
          externalId: 'fake-1',
          username: 'dave',
          email: 'dave@example.com',
          thumb: 'https://idp.example.com/dave.png',
          source: 'fake-idp',
        },
      ],
    };

    app = await buildApp({
      config,
      db,
      plexAuth,
      extraUserDirectoryAdapters: [fakeAdapter],
      logger: false,
    });

    const adminUser = upsertUser(db, {
      plexUserId: '100',
      username: 'alice-owner',
      email: 'alice@example.com',
      thumb: 'https://plex.tv/users/alice/avatar.png',
      role: 'admin',
    });
    const regularUser = upsertUser(db, {
      plexUserId: '201',
      username: 'bob',
      email: 'bob@example.com',
      thumb: 'https://plex.tv/users/bob/avatar?c=1&size=64',
      role: 'user',
    });

    const adminSession = createSession(
      db,
      { userId: adminUser.id, ttlDays: config.sessionTtlDays },
      config.sessionSecret,
    );
    const userSession = createSession(
      db,
      { userId: regularUser.id, ttlDays: config.sessionTtlDays },
      config.sessionSecret,
    );

    // Unauthenticated -> 401
    const unauthRes = await app.inject({ method: 'GET', url: '/api/admin/users/directory' });
    expect(unauthRes.statusCode).toBe(401);

    // Non-admin -> 403
    const nonAdminRes = await app.inject({
      method: 'GET',
      url: '/api/admin/users/directory',
      cookies: { [SESSION_COOKIE_NAME]: userSession.rawToken },
    });
    expect(nonAdminRes.statusCode).toBe(403);

    // Admin -> 200 with joined signedIn + role across Plex and second adapter
    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/admin/users/directory',
      cookies: { [SESSION_COOKIE_NAME]: adminSession.rawToken },
    });
    expect(adminRes.statusCode).toBe(200);

    const parsed = AdminUserDirectoryResponseSchema.parse(adminRes.json());
    expect(parsed.users).toEqual([
      {
        externalId: '100',
        username: 'alice-owner',
        email: 'alice@example.com',
        thumb: 'https://plex.tv/users/alice/avatar.png',
        source: 'plex',
        signedIn: true,
        role: 'admin',
      },
      {
        externalId: '201',
        username: 'bob',
        email: 'bob@example.com',
        thumb: 'https://plex.tv/users/bob/avatar?c=1&size=64',
        source: 'plex',
        signedIn: true,
        role: 'user',
      },
      {
        externalId: '202',
        username: 'carol',
        email: null,
        thumb: null,
        source: 'plex',
        signedIn: false,
        role: null,
      },
      {
        externalId: 'fake-1',
        username: 'dave',
        email: 'dave@example.com',
        thumb: 'https://idp.example.com/dave.png',
        source: 'fake-idp',
        signedIn: false,
        role: null,
      },
    ]);

    db.close();
  });
});
