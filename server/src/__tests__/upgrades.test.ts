import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  DonationLinkSchema,
  UpgradeGoalSchema,
  UpgradesOverviewResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createDonationLink, createUpgradeGoal } from '../db/upgrades.js';
import { CSRF_HEADER_NAME, createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

interface TestSession {
  readonly cookieHeader: string;
  readonly csrfToken: string;
}

describe('/api/upgrades and /api/admin/upgrades routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  async function setupApp(): Promise<{ app: FastifyInstance; db: Database.Database }> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
      logger: false,
    });
    return { app, db };
  }

  function createUserSession(
    database: Database.Database,
    opts: { plexUserId: string; username: string; role: 'admin' | 'user' },
  ): TestSession {
    const user = upsertUser(database, {
      plexUserId: opts.plexUserId,
      username: opts.username,
      email: `${opts.username}@example.com`,
      thumb: null,
      role: opts.role,
    });
    const session = createSession(database, {
      userId: user.id,
      ttlDays: 14,
      sessionSecret: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }).sessionSecret,
    });
    return {
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('GET /api/upgrades returns 401 unauthenticated and hides disabled donation links for authenticated users', async () => {
    const { app: server, db: database } = await setupApp();

    const unauthRes = await server.inject({
      method: 'GET',
      url: '/api/upgrades',
    });
    expect(unauthRes.statusCode).toBe(401);

    createUpgradeGoal(database, {
      title: '20TB Parity Drive',
      description: 'Expand array capacity',
      targetCents: 35000,
      currentCents: 12000,
      status: 'funding',
      priority: 10,
    });
    createDonationLink(database, {
      label: 'Ko-fi',
      provider: 'kofi',
      url: 'https://ko-fi.com/homelobby',
      description: 'Support server upgrades',
      sortOrder: 10,
      enabled: true,
    });
    createDonationLink(database, {
      label: 'Disabled Stripe',
      provider: 'stripe',
      url: 'https://donate.stripe.com/test',
      description: 'Hidden link',
      sortOrder: 20,
      enabled: false,
    });

    const userSession = createUserSession(database, {
      plexUserId: 'plex-user-1',
      username: 'member',
      role: 'user',
    });

    const authedRes = await server.inject({
      method: 'GET',
      url: '/api/upgrades',
      headers: {
        cookie: userSession.cookieHeader,
      },
    });
    expect(authedRes.statusCode).toBe(200);

    const parsed = UpgradesOverviewResponseSchema.parse(authedRes.json());
    expect(parsed.goals).toHaveLength(1);
    expect(parsed.goals[0]?.title).toBe('20TB Parity Drive');
    expect(parsed.donationLinks).toHaveLength(1);
    expect(parsed.donationLinks[0]?.label).toBe('Ko-fi');
  });

  it('GET /api/admin/upgrades returns 403 for non-admin and includes disabled donation links for admin', async () => {
    const { app: server, db: database } = await setupApp();

    createDonationLink(database, {
      label: 'Enabled Link',
      provider: 'kofi',
      url: 'https://ko-fi.com/homelobby',
      description: '',
      sortOrder: 10,
      enabled: true,
    });
    createDonationLink(database, {
      label: 'Disabled Link',
      provider: 'paypal',
      url: 'https://paypal.me/homelobby',
      description: '',
      sortOrder: 20,
      enabled: false,
    });

    const userSession = createUserSession(database, {
      plexUserId: 'plex-user-1',
      username: 'member',
      role: 'user',
    });
    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'owner',
      role: 'admin',
    });

    const forbiddenRes = await server.inject({
      method: 'GET',
      url: '/api/admin/upgrades',
      headers: {
        cookie: userSession.cookieHeader,
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    const adminRes = await server.inject({
      method: 'GET',
      url: '/api/admin/upgrades',
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(adminRes.statusCode).toBe(200);

    const parsed = UpgradesOverviewResponseSchema.parse(adminRes.json());
    expect(parsed.donationLinks).toHaveLength(2);
    expect(parsed.donationLinks.map((l) => l.label)).toEqual(['Enabled Link', 'Disabled Link']);
  });

  it('admin CRUD for upgrade goals works end-to-end including completedAt transition on installed status and CSRF enforcement', async () => {
    const { app: server, db: database } = await setupApp();
    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'owner',
      role: 'admin',
    });

    const noCsrfCreate = await server.inject({
      method: 'POST',
      url: '/api/admin/upgrades/goals',
      headers: {
        cookie: adminSession.cookieHeader,
      },
      payload: {
        title: 'NVMe Cache',
        targetCents: 15000,
      },
    });
    expect(noCsrfCreate.statusCode).toBe(403);

    const createRes = await server.inject({
      method: 'POST',
      url: '/api/admin/upgrades/goals',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        title: 'NVMe Cache',
        description: '2TB Gen4 NVMe',
        targetCents: 15000,
        currentCents: 5000,
        status: 'funding',
        priority: 5,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json() as { goal: unknown };
    const createdGoal = UpgradeGoalSchema.parse(createdBody.goal);
    expect(createdGoal.completedAt).toBeNull();
    expect(createdGoal.status).toBe('funding');

    const noCsrfPatch = await server.inject({
      method: 'PATCH',
      url: `/api/admin/upgrades/goals/${createdGoal.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
      },
      payload: {
        status: 'installed',
      },
    });
    expect(noCsrfPatch.statusCode).toBe(403);

    const installRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/upgrades/goals/${createdGoal.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        status: 'installed',
        currentCents: 15000,
      },
    });
    expect(installRes.statusCode).toBe(200);
    const installedGoal = UpgradeGoalSchema.parse(
      (installRes.json() as { goal: unknown }).goal,
    );
    expect(installedGoal.status).toBe('installed');
    expect(installedGoal.completedAt).not.toBeNull();

    const revertRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/upgrades/goals/${createdGoal.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        status: 'ordered',
      },
    });
    expect(revertRes.statusCode).toBe(200);
    const revertedGoal = UpgradeGoalSchema.parse(
      (revertRes.json() as { goal: unknown }).goal,
    );
    expect(revertedGoal.status).toBe('ordered');
    expect(revertedGoal.completedAt).toBeNull();

    const noCsrfDelete = await server.inject({
      method: 'DELETE',
      url: `/api/admin/upgrades/goals/${createdGoal.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(noCsrfDelete.statusCode).toBe(403);

    const deleteRes = await server.inject({
      method: 'DELETE',
      url: `/api/admin/upgrades/goals/${createdGoal.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json()).toEqual({ ok: true });

    const notFoundDelete = await server.inject({
      method: 'DELETE',
      url: `/api/admin/upgrades/goals/${createdGoal.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(notFoundDelete.statusCode).toBe(404);
  });

  it('admin CRUD for donation links works end-to-end and rejects SSRF/non-HTTP URLs with 400', async () => {
    const { app: server, db: database } = await setupApp();
    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'owner',
      role: 'admin',
    });

    const ssrfCreateRes = await server.inject({
      method: 'POST',
      url: '/api/admin/upgrades/donations',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        label: 'Metadata Probe',
        provider: 'other',
        url: 'http://169.254.169.254/latest/meta-data',
      },
    });
    expect(ssrfCreateRes.statusCode).toBe(400);

    const nonHttpCreateRes = await server.inject({
      method: 'POST',
      url: '/api/admin/upgrades/donations',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        label: 'Javascript URL',
        provider: 'other',
        url: 'javascript:alert(1)',
      },
    });
    expect(nonHttpCreateRes.statusCode).toBe(400);

    const createRes = await server.inject({
      method: 'POST',
      url: '/api/admin/upgrades/donations',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        label: 'GitHub Sponsors',
        provider: 'github',
        url: 'https://github.com/sponsors/homelobby',
        description: 'Monthly support',
        sortOrder: 1,
        enabled: true,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdLink = DonationLinkSchema.parse(
      (createRes.json() as { donationLink: unknown }).donationLink,
    );
    expect(createdLink.label).toBe('GitHub Sponsors');

    const ssrfPatchRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/upgrades/donations/${createdLink.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        url: 'http://metadata.google.internal/computeMetadata/v1/',
      },
    });
    expect(ssrfPatchRes.statusCode).toBe(400);

    const patchRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/upgrades/donations/${createdLink.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        label: 'GitHub Sponsors Updated',
        enabled: false,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updatedLink = DonationLinkSchema.parse(
      (patchRes.json() as { donationLink: unknown }).donationLink,
    );
    expect(updatedLink.label).toBe('GitHub Sponsors Updated');
    expect(updatedLink.enabled).toBe(false);

    const deleteRes = await server.inject({
      method: 'DELETE',
      url: `/api/admin/upgrades/donations/${createdLink.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json()).toEqual({ ok: true });

    const missingDeleteRes = await server.inject({
      method: 'DELETE',
      url: `/api/admin/upgrades/donations/${createdLink.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(missingDeleteRes.statusCode).toBe(404);
  });
});
