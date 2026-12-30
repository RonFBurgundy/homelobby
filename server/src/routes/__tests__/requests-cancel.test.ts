import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { RecentRequestsResponseSchema } from '@homelobby/shared';
import { buildApp } from '../../app.js';
import { loadConfig } from '../../config.js';
import { openDatabase, upsertUser } from '../../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../../security/sessions.js';
import {
  createRequestSourceRegistry,
  RequestCancelRefusal,
  type RequestSource,
  type SourceRecentRequestItem,
} from '../../services/requests/index.js';

function makeItem(id: string, requestedBy: string): SourceRecentRequestItem {
  return {
    id,
    domain: 'media',
    mediaType: 'movie',
    externalId: id,
    title: `Title ${id}`,
    subtitle: '2026',
    imageUrl: null,
    status: 'pending',
    requestedBy,
    requestedByViewer: true,
    canCancel: true,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-06-01T00:00:00.000Z',
    group: null,
    book: null,
  };
}

describe('DELETE /api/requests/item/:sourceId/:itemId', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(sources: readonly RequestSource[]) {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const database = openDatabase(':memory:');
    db = database;

    const mk = (plexUserId: string, username: string, role: 'user' | 'admin') => {
      const user = upsertUser(database, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role,
      });
      const s = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      return {
        user,
        cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`,
        csrf: s.csrfToken,
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`,
          [CSRF_HEADER_NAME]: s.csrfToken,
        },
      };
    };

    const alice = mk('55501', 'alice', 'user');
    const admin = mk('55599', 'root', 'admin');
    const registry = createRequestSourceRegistry();
    for (const s of sources) registry.register(s);
    const server = await buildApp({
      config,
      db: database,
      requestSources: registry,
      logger: false,
      startBackgroundWorkers: false,
    });
    app = server;
    return { server, alice, admin };
  }

  it('requires authentication (401) and CSRF token (403)', async () => {
    const cancelSpy = vi.fn(async () => undefined);
    const fake: RequestSource = {
      id: 'fakeflix',
      label: 'Fakeflix',
      domain: 'media',
      mediaTypes: ['movie'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async () => [makeItem('fakeflix:1', 'alice')],
      cancelRequest: cancelSpy,
    };
    const { server, alice } = await setup([fake]);

    const unauth = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/fakeflix/fakeflix:1',
    });
    expect(unauth.statusCode).toBe(401);

    const noCsrf = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/fakeflix/fakeflix:1',
      headers: { cookie: alice.cookie },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(cancelSpy).not.toHaveBeenCalled();
  });

  it('returns 404 for unknown sources, sources without cancelRequest, and disabled features', async () => {
    const readOnlySource: RequestSource = {
      id: 'readonlysrc',
      label: 'ReadOnly',
      domain: 'media',
      mediaTypes: ['movie'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async () => [makeItem('readonlysrc:1', 'alice')],
    };
    const gatedSource: RequestSource = {
      id: 'gatedsrc',
      label: 'Gated',
      domain: 'music',
      featureIds: ['music'],
      mediaTypes: ['album'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async () => [],
      cancelRequest: vi.fn(async () => undefined),
    };
    const { server, alice, admin } = await setup([readOnlySource, gatedSource]);

    expect(
      (
        await server.inject({
          method: 'DELETE',
          url: '/api/requests/item/unknown/item:1',
          headers: alice.headers,
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await server.inject({
          method: 'DELETE',
          url: '/api/requests/item/readonlysrc/readonlysrc:1',
          headers: alice.headers,
        })
      ).statusCode,
    ).toBe(404);

    // Disable 'music' feature -> gated source becomes 404
    const off = await server.inject({
      method: 'PUT',
      url: '/api/admin/features/music',
      headers: admin.headers,
      payload: { enabled: false },
    });
    expect(off.statusCode).toBe(200);

    expect(
      (
        await server.inject({
          method: 'DELETE',
          url: '/api/requests/item/gatedsrc/gatedsrc:1',
          headers: alice.headers,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('cancels end to end through a registered fake second source (invariant 7) and invalidates recent cache', async () => {
    let items = [makeItem('fakeflix:1', 'alice'), makeItem('fakeflix:2', 'alice')];
    const cancelCalls: Array<{ viewerId: number; itemId: string }> = [];

    const firstSource: RequestSource = {
      id: 'firstsrc',
      label: 'First',
      domain: 'media',
      mediaTypes: ['movie'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async () => [],
    };
    const fakeSecondSource: RequestSource = {
      id: 'fakeflix',
      label: 'Fakeflix',
      domain: 'media',
      mediaTypes: ['movie'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: vi.fn(async () => items),
      cancelRequest: async ({ viewer, itemId }) => {
        cancelCalls.push({ viewerId: viewer.id, itemId });
        if (!items.some((i) => i.id === itemId)) {
          throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
        }
        items = items.filter((i) => i.id !== itemId);
      },
    };

    const { server, alice } = await setup([firstSource, fakeSecondSource]);

    // Populate recent-requests SWR cache
    const before = RecentRequestsResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/recent',
          headers: { cookie: alice.cookie },
        })
      ).json(),
    );
    expect(before.items.map((i) => i.id)).toEqual(['fakeflix:1', 'fakeflix:2']);

    // Cancel through the generic route
    const del = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/fakeflix/fakeflix:1',
      headers: alice.headers,
    });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ ok: true });
    expect(cancelCalls).toEqual([{ viewerId: alice.user.id, itemId: 'fakeflix:1' }]);

    // Next GET /api/requests/recent WITHOUT no-cache header must see the invalidated feed
    const after = RecentRequestsResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/recent',
          headers: { cookie: alice.cookie },
        })
      ).json(),
    );
    expect(after.items.map((i) => i.id)).toEqual(['fakeflix:2']);

    // Cancelling the same item again maps RequestCancelRefusal(404)
    const secondDel = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/fakeflix/fakeflix:1',
      headers: alice.headers,
    });
    expect(secondDel.statusCode).toBe(404);
    expect(secondDel.json()).toMatchObject({ code: 'not_found' });
  });

  it('maps typed refusals (403/409) and hides secrets behind a generic 502 on unexpected failures', async () => {
    const flakySource: RequestSource = {
      id: 'flaky',
      label: 'Flaky',
      domain: 'media',
      mediaTypes: ['movie'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async () => [],
      cancelRequest: async ({ itemId }) => {
        if (itemId === 'forbidden') {
          throw new RequestCancelRefusal(403, 'forbidden', 'Not allowed to cancel this request');
        }
        if (itemId === 'conflict') {
          throw new RequestCancelRefusal(409, 'conflict', 'Already fulfilled');
        }
        throw new Error('Upstream boom api_key=super-secret-value');
      },
    };
    const { server, alice } = await setup([flakySource]);

    const res403 = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/flaky/forbidden',
      headers: alice.headers,
    });
    expect(res403.statusCode).toBe(403);
    expect(res403.json()).toEqual({ error: 'Not allowed to cancel this request', code: 'forbidden' });

    const res409 = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/flaky/conflict',
      headers: alice.headers,
    });
    expect(res409.statusCode).toBe(409);
    expect(res409.json()).toEqual({ error: 'Already fulfilled', code: 'conflict' });

    const res502 = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/flaky/boom',
      headers: alice.headers,
    });
    expect(res502.statusCode).toBe(502);
    expect(res502.body).not.toContain('super-secret-value');
    expect(res502.json()).toEqual({ error: 'Unable to cancel request' });
  });
});
