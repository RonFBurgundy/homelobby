import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  SetupOverviewResponseSchema,
  UserSetupResponseSchema,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { SetupSource } from '../services/setup/index.js';

let app: FastifyInstance | undefined;
let db: Database.Database | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  db?.close();
  db = undefined;
});

function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SESSION_SECRET: 'setup-routes-test-secret-0123456789abcdef',
  });
}

describe('setup status routes', () => {
  it("own setup returns only the caller's items", async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bob = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    const aliceSession = createSession(db, { userId: alice.id, ttlDays: 7 }, cfg.sessionSecret);

    const perUserSource: SetupSource = {
      id: 'per-user-fake',
      isConfigured: () => true,
      async list(user: AuthUser) {
        return [
          {
            id: `fake:${user.username}`,
            serviceSlug: 'fake',
            label: `Setup for ${user.username}`,
            state: user.id === alice.id ? 'done' : 'todo',
            detail: null,
            at: null,
            action: null,
          },
        ];
      },
    };

    app = await buildApp({
      config: cfg,
      db,
      extraSetupSources: [perUserSource],
    });

    const unauthed = await app.inject({ method: 'GET', url: '/api/activity/me/setup' });
    expect(unauthed.statusCode).toBe(401);

    const res = await app.inject({
      method: 'GET',
      url: `/api/activity/me/setup?userId=${bob.id}`,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const parsed = UserSetupResponseSchema.parse(res.json());
    expect(parsed.items.some((item) => item.id === 'fake:alice' && item.state === 'done')).toBe(true);
    expect(parsed.items.some((item) => item.id === 'fake:bob')).toBe(false);
  });

  it('admin overview lists every user with counts; 403 for regular users', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'admin',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });

    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);
    const aliceSession = createSession(db, { userId: alice.id, ttlDays: 7 }, cfg.sessionSecret);

    const fakeSource: SetupSource = {
      id: 'overview-fake',
      isConfigured: () => true,
      async list(user: AuthUser) {
        return [
          {
            id: 'step-1',
            serviceSlug: 'fake',
            label: 'Step 1',
            state: user.id === admin.id ? 'done' : 'todo',
            detail: null,
            at: null,
            action: null,
          },
          {
            id: 'step-2',
            serviceSlug: 'fake',
            label: 'Step 2',
            state: 'dismissed',
            detail: null,
            at: null,
            action: null,
          },
        ];
      },
    };

    app = await buildApp({
      config: cfg,
      db,
      extraSetupSources: [fakeSource],
    });

    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/admin/activity/setup',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}` },
    });
    expect(forbidden.statusCode).toBe(403);

    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/activity/setup',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const parsed = SetupOverviewResponseSchema.parse(res.json());
    expect(parsed.users.map((u) => u.user.id).sort((a, b) => a - b)).toEqual(
      [admin.id, alice.id].sort((a, b) => a - b),
    );
    const adminRow = parsed.users.find((u) => u.user.id === admin.id);
    const aliceRow = parsed.users.find((u) => u.user.id === alice.id);
    expect(adminRow?.done).toBeGreaterThanOrEqual(1);
    expect(adminRow?.dismissed).toBeGreaterThanOrEqual(1);
    expect(aliceRow?.todo).toBeGreaterThanOrEqual(1);
  });

  it("admin ?userId returns that user's items; unknown id 404", async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'admin',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });

    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);

    const fakeSource: SetupSource = {
      id: 'target-fake',
      isConfigured: () => true,
      async list(user: AuthUser) {
        return [
          {
            id: `target:${user.username}`,
            serviceSlug: 'fake',
            label: `Target ${user.username}`,
            state: 'todo',
            detail: null,
            at: null,
            action: null,
          },
        ];
      },
    };

    app = await buildApp({
      config: cfg,
      db,
      extraSetupSources: [fakeSource],
    });

    const targetRes = await app.inject({
      method: 'GET',
      url: `/api/admin/activity/setup?userId=${alice.id}`,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(targetRes.statusCode).toBe(200);
    expect(targetRes.headers['cache-control']).toBe('private, no-store');
    const parsed = UserSetupResponseSchema.parse(targetRes.json());
    expect(parsed.items.some((item) => item.id === 'target:alice')).toBe(true);
    expect(parsed.items.some((item) => item.id === 'target:admin')).toBe(false);

    const missingRes = await app.inject({
      method: 'GET',
      url: '/api/admin/activity/setup?userId=999999',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(missingRes.statusCode).toBe(404);

    const invalidRes = await app.inject({
      method: 'GET',
      url: '/api/admin/activity/setup?userId=abc',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(invalidRes.statusCode).toBe(400);
  });

  it('extraSetupSources fake integration shows up', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const aliceSession = createSession(db, { userId: alice.id, ttlDays: 7 }, cfg.sessionSecret);

    const extraSource: SetupSource = {
      id: 'extra-fake-integration',
      isConfigured: () => true,
      async list() {
        return [
          {
            id: 'extra:1',
            serviceSlug: 'extra-service',
            label: 'Connect Extra Service',
            state: 'todo',
            detail: 'Not linked yet',
            at: null,
            action: null,
          },
        ];
      },
    };

    app = await buildApp({
      config: cfg,
      db,
      extraSetupSources: [extraSource],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/activity/me/setup',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    const parsed = UserSetupResponseSchema.parse(res.json());
    expect(parsed.items).toContainEqual({
      id: 'extra:1',
      sourceId: 'extra-fake-integration',
      serviceSlug: 'extra-service',
      label: 'Connect Extra Service',
      state: 'todo',
      detail: 'Not linked yet',
      at: null,
      action: null,
    });
  });
});
