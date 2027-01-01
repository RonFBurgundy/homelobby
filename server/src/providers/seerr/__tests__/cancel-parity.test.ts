import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  RecentRequestsResponseSchema,
  SeerrRequestsListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../../../app.js';
import { loadConfig } from '../../../config.js';
import { openDatabase, upsertUser } from '../../../db/index.js';
import { createSeerrClient } from '../../index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../../../security/sessions.js';

const JSON_HEADERS = { 'content-type': 'application/json' };
const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });

interface SeerrFixture {
  readonly id: number;
  readonly label: string;
  readonly owner: 'alice' | 'bob';
  /** Seerr numeric request status: 1 pending, 2 approved, 3 declined, 4 failed, 5 completed. */
  readonly status: number;
  /** Seerr numeric media status: 2 pending, 3 processing, 4 partially_available, 5 available. */
  readonly mediaStatus: number;
  readonly is4k?: boolean;
  /** Seerr 4K media status, same codes as `mediaStatus`. */
  readonly mediaStatus4k?: number;
}

const FIXTURES: readonly SeerrFixture[] = [
  // Alice's requests (all statuses)
  { id: 101, label: 'alice pending', owner: 'alice', status: 1, mediaStatus: 2 },
  { id: 102, label: 'alice approved/processing', owner: 'alice', status: 2, mediaStatus: 3 },
  { id: 103, label: 'alice declined', owner: 'alice', status: 3, mediaStatus: 2 },
  { id: 104, label: 'alice failed', owner: 'alice', status: 4, mediaStatus: 2 },
  { id: 105, label: 'alice partially available', owner: 'alice', status: 2, mediaStatus: 4 },
  { id: 106, label: 'alice available (media)', owner: 'alice', status: 2, mediaStatus: 5 },
  { id: 107, label: 'alice completed', owner: 'alice', status: 5, mediaStatus: 5 },
  // The request's own target decides, not the title's display status.
  { id: 108, label: 'alice pending on partly available title', owner: 'alice', status: 1, mediaStatus: 4 },
  { id: 109, label: 'alice pending on available title', owner: 'alice', status: 1, mediaStatus: 5 },
  { id: 110, label: 'alice pending 4K, HD available', owner: 'alice', status: 1, mediaStatus: 5, is4k: true, mediaStatus4k: 2 },
  { id: 111, label: 'alice approved 4K, HD available', owner: 'alice', status: 2, mediaStatus: 5, is4k: true, mediaStatus4k: 3 },
  { id: 112, label: 'alice approved 4K, 4K available', owner: 'alice', status: 2, mediaStatus: 3, is4k: true, mediaStatus4k: 5 },
  { id: 113, label: 'alice declined on available title', owner: 'alice', status: 3, mediaStatus: 5 },
  // Bob's requests (all statuses)
  { id: 201, label: 'bob pending', owner: 'bob', status: 1, mediaStatus: 2 },
  { id: 202, label: 'bob approved/processing', owner: 'bob', status: 2, mediaStatus: 3 },
  { id: 203, label: 'bob declined', owner: 'bob', status: 3, mediaStatus: 2 },
  { id: 204, label: 'bob failed', owner: 'bob', status: 4, mediaStatus: 2 },
  { id: 205, label: 'bob partially available', owner: 'bob', status: 2, mediaStatus: 4 },
  { id: 206, label: 'bob available (media)', owner: 'bob', status: 2, mediaStatus: 5 },
  { id: 207, label: 'bob completed', owner: 'bob', status: 5, mediaStatus: 5 },
];

const SEERR_USERS = {
  alice: { id: 9, plexId: 55501, plexUsername: 'alice' },
  bob: { id: 12, plexId: 55502, plexUsername: 'bob' },
  admin: { id: 1, plexId: 55500, plexUsername: 'admin' },
} as const;

function rawSeerrRow(f: SeerrFixture): Record<string, unknown> {
  const owner = SEERR_USERS[f.owner];
  return {
    id: f.id,
    status: f.status,
    is4k: f.is4k ?? false,
    createdAt: `2026-01-01T00:${String(f.id % 60).padStart(2, '0')}:00.000Z`,
    seasons: [{ seasonNumber: 1 }],
    media: {
      tmdbId: 1000 + f.id,
      mediaType: 'tv',
      status: f.mediaStatus,
      ...(f.mediaStatus4k !== undefined ? { status4k: f.mediaStatus4k } : {}),
      name: `Show ${f.label}`,
      posterPath: '/p.jpg',
      firstAirDate: '2020-01-01',
    },
    requestedBy: owner,
  };
}

describe('Seerr cancel parity (list canCancel === DELETE authorization)', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup() {
    const deleted: number[] = [];
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname === '/api/v1/user') {
        return json({ results: [SEERR_USERS.admin, SEERR_USERS.alice, SEERR_USERS.bob] });
      }
      if (url.pathname === '/api/v1/request' && method === 'GET') {
        const requestedBy = url.searchParams.get('requestedBy');
        const rows = FIXTURES.filter(
          (f) => requestedBy === null || String(SEERR_USERS[f.owner].id) === requestedBy,
        ).map(rawSeerrRow);
        return json({ pageInfo: { results: rows.length }, results: rows });
      }
      const single = /^\/api\/v1\/request\/(\d+)$/.exec(url.pathname);
      if (single) {
        const id = Number(single[1]);
        const fixture = FIXTURES.find((f) => f.id === id);
        if (!fixture) return json({ message: 'Not found' }, 404);
        if (method === 'GET') return json(rawSeerrRow(fixture));
        if (method === 'DELETE') {
          deleted.push(id);
          return new Response(null, { status: 204 });
        }
        if (method === 'PUT') {
          return json(rawSeerrRow(fixture));
        }
      }
      return json({ message: 'Not found' }, 404);
    });

    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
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
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`,
          [CSRF_HEADER_NAME]: s.csrfToken,
        },
      };
    };

    const alice = mk('55501', 'alice', 'user');
    const admin = mk('55500', 'admin', 'admin');
    const seerr = createSeerrClient({ config, fetchImpl: seerrFetch });
    const server = await buildApp({
      config,
      db: database,
      seerr,
      logger: false,
      startBackgroundWorkers: false,
    });
    app = server;
    return { server, alice, admin, deleted, seerrFetch };
  }

  it('matches list canCancel to DELETE outcome for every status x role x ownership (domain + generic routes)', async () => {
    const { server, alice, admin } = await setup();

    // 1. Regular user (alice): own requests listed in scope=mine; other user's (bob's) not listed and all forbidden.
    const aliceList = SeerrRequestsListResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/media/requests',
          headers: alice.headers,
        })
      ).json(),
    );
    const aliceRecent = RecentRequestsResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/recent',
          headers: alice.headers,
        })
      ).json(),
    );

    const aliceMap = new Map(aliceList.requests.map((r) => [r.id, r]));
    const aliceRecentMap = new Map(aliceRecent.items.map((r) => [r.id, r]));

    for (const f of FIXTURES) {
      const listed = aliceMap.get(f.id);
      const recent = aliceRecentMap.get(`seerr:${f.id}`);
      const expectedCanCancel = f.owner === 'alice' && f.status === 1;

      if (f.owner === 'alice') {
        expect(listed?.canCancel, f.label).toBe(expectedCanCancel);
        expect(listed?.cancelRemovesRecordOnly, f.label).toBe(false);
        expect(listed?.requestedByViewer, f.label).toBe(true);
        expect(recent?.canCancel, `recent ${f.label}`).toBe(expectedCanCancel);
        expect(recent?.cancelRemovesRecordOnly, `recent ${f.label}`).toBe(false);
        expect(recent?.requestedByViewer, `recent ${f.label}`).toBe(true);
      } else {
        expect(listed, f.label).toBeUndefined();
        expect(recent, `recent ${f.label}`).toBeUndefined();
      }

      const domainDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/media/requests/${f.id}`,
        headers: alice.headers,
      });
      const genericDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/item/seerr/seerr:${f.id}`,
        headers: alice.headers,
      });
      expect(domainDel.statusCode === 200, `alice domain DELETE ${f.label}`).toBe(expectedCanCancel);
      expect(genericDel.statusCode === 200, `alice generic DELETE ${f.label}`).toBe(expectedCanCancel);
      if (!expectedCanCancel) {
        const refused = f.owner === 'alice' ? 403 : 404;
        expect(domainDel.statusCode, f.label).toBe(refused);
        expect(genericDel.statusCode, f.label).toBe(refused);
      }
    }

    // 2. Admin (admin, viewing scope=all): can cancel any user's pending/processing/declined/failed; never available/partially_available.
    const adminList = SeerrRequestsListResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/media/requests?scope=all',
          headers: admin.headers,
        })
      ).json(),
    );
    const adminRecent = RecentRequestsResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/recent',
          headers: admin.headers,
        })
      ).json(),
    );
    const adminMap = new Map(adminList.requests.map((r) => [r.id, r]));
    const adminRecentMap = new Map(adminRecent.items.map((r) => [r.id, r]));

    for (const f of FIXTURES) {
      const listed = adminMap.get(f.id);
      const recent = adminRecentMap.get(`seerr:${f.id}`);
      const target = f.is4k ? f.mediaStatus4k : f.mediaStatus;
      const expectedCanCancel = !(f.status === 5 || (f.status === 2 && target === 5));
      const expectedRecordOnly = expectedCanCancel && f.status !== 1;

      expect(listed?.canCancel, `admin list ${f.label}`).toBe(expectedCanCancel);
      expect(listed?.cancelRemovesRecordOnly, `admin list ${f.label}`).toBe(expectedRecordOnly);
      expect(listed?.requestedByViewer, `admin list ${f.label}`).toBe(false);

      expect(recent?.canCancel, `admin recent ${f.label}`).toBe(expectedCanCancel);
      expect(recent?.cancelRemovesRecordOnly, `admin recent ${f.label}`).toBe(expectedRecordOnly);
      expect(recent?.requestedByViewer, `admin recent ${f.label}`).toBe(false);

      const domainDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/media/requests/${f.id}`,
        headers: admin.headers,
      });
      const genericDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/item/seerr/seerr:${f.id}`,
        headers: admin.headers,
      });
      expect(domainDel.statusCode === 200, `admin domain DELETE ${f.label}`).toBe(listed?.canCancel);
      expect(genericDel.statusCode === 200, `admin generic DELETE ${f.label}`).toBe(recent?.canCancel);
      if (!expectedCanCancel) {
        expect(domainDel.statusCode).toBe(403);
        expect(genericDel.statusCode).toBe(403);
      }
    }
  });

  it('drops the cached media home rows after a cancel through the generic route', async () => {
    const { server, alice, seerrFetch } = await setup();
    const discoverCalls = () =>
      seerrFetch.mock.calls.filter(([input]) => String(input).includes('/api/v1/discover')).length;
    const home = () =>
      server.inject({ method: 'GET', url: '/api/requests/media/home', headers: alice.headers });

    await home();
    const first = discoverCalls();
    await home();
    expect(discoverCalls()).toBe(first);

    const res = await server.inject({
      method: 'DELETE',
      url: '/api/requests/item/seerr/seerr:101',
      headers: alice.headers,
    });
    expect(res.statusCode).toBe(200);
    await home();
    expect(discoverCalls()).toBeGreaterThan(first);
  });

  it('returns 404 for unknown Seerr request ids and keeps season editing own-pending only', async () => {
    const { server, admin } = await setup();

    expect(
      (
        await server.inject({
          method: 'DELETE',
          url: '/api/requests/media/requests/9999',
          headers: admin.headers,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await server.inject({
          method: 'DELETE',
          url: '/api/requests/item/seerr/seerr:9999',
          headers: admin.headers,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await server.inject({
          method: 'DELETE',
          url: '/api/requests/item/seerr/bad-id',
          headers: admin.headers,
        })
      ).statusCode,
    ).toBe(404);

    // Admin still cannot edit seasons on another user's pending request
    const editRes = await server.inject({
      method: 'PUT',
      url: '/api/requests/media/requests/101/seasons',
      headers: admin.headers,
      payload: { seasons: [1, 2] },
    });
    expect(editRes.statusCode).toBe(404);
  });
});
