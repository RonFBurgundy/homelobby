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
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../../../security/sessions.js';
import { encodeOmbiRequestId } from '../sources/ombi.js';

const OMBI_URL = 'http://192.168.1.30:3579';
const OMBI_KEY = 'ombi-admin-secret-9999';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface OmbiFixture {
  readonly id: number;
  readonly mediaType: 'movie' | 'tv';
  readonly label: string;
  readonly owner: 'alice' | 'bob';
  readonly approved: boolean;
  readonly available: boolean;
  readonly denied: boolean;
  readonly partlyAvailable?: boolean;
}

const FIXTURES: readonly OmbiFixture[] = [
  // Alice's requests
  { id: 10, mediaType: 'movie', label: 'alice pending movie', owner: 'alice', approved: false, available: false, denied: false },
  { id: 11, mediaType: 'movie', label: 'alice approved movie', owner: 'alice', approved: true, available: false, denied: false },
  { id: 12, mediaType: 'movie', label: 'alice declined movie', owner: 'alice', approved: false, available: false, denied: true },
  { id: 13, mediaType: 'movie', label: 'alice available movie', owner: 'alice', approved: true, available: true, denied: false },
  { id: 14, mediaType: 'tv', label: 'alice partly available tv', owner: 'alice', approved: true, available: false, denied: false, partlyAvailable: true },
  { id: 15, mediaType: 'tv', label: 'alice pending on partly available tv', owner: 'alice', approved: false, available: false, denied: false, partlyAvailable: true },
  // Bob's requests
  { id: 20, mediaType: 'movie', label: 'bob pending movie', owner: 'bob', approved: false, available: false, denied: false },
  { id: 21, mediaType: 'movie', label: 'bob approved movie', owner: 'bob', approved: true, available: false, denied: false },
  { id: 22, mediaType: 'movie', label: 'bob declined movie', owner: 'bob', approved: false, available: false, denied: true },
  { id: 23, mediaType: 'movie', label: 'bob available movie', owner: 'bob', approved: true, available: true, denied: false },
  { id: 24, mediaType: 'tv', label: 'bob partly available tv', owner: 'bob', approved: true, available: false, denied: false, partlyAvailable: true },
];

const OMBI_USERS = [
  { id: 'u-admin', userName: 'boss', emailAddress: null, userType: 2, providerUserId: '9004', claims: [{ value: 'Admin', enabled: true }] },
  { id: 'u-alice', userName: 'alice', emailAddress: 'alice@example.com', userType: 2, providerUserId: '9001', claims: [] },
  { id: 'u-bob', userName: 'bob', emailAddress: 'bob@example.com', userType: 2, providerUserId: '9002', claims: [] },
];

describe('Ombi cancel parity (list canCancel === DELETE authorization)', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
    vi.unstubAllGlobals();
  });

  async function setup() {
    const deleted: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname === '/api/v1/Identity/Users') return json(OMBI_USERS);
      if (url.pathname === '/api/v1/Request/movie' && method === 'GET') {
        return json(
          FIXTURES.filter((f) => f.mediaType === 'movie').map((f) => ({
            id: f.id,
            theMovieDbId: 600 + f.id,
            title: f.label,
            posterPath: '/p.jpg',
            releaseDate: '2020-01-01T00:00:00Z',
            requestedDate: `2026-12-23T20:${String(f.id).padStart(2, '0')}:00Z`,
            approved: f.approved,
            available: f.available,
            denied: f.denied ? true : null,
            requestedUser: { id: `u-${f.owner}`, userName: f.owner },
          })),
        );
      }
      if (url.pathname === '/api/v1/Request/tv' && method === 'GET') {
        return json(
          FIXTURES.filter((f) => f.mediaType === 'tv').map((f) => ({
            id: 500 + f.id,
            externalProviderId: 700 + f.id,
            title: f.label,
            background: '/bg.jpg',
            releaseDate: '2020-01-01T00:00:00Z',
            childRequests: [
              {
                id: f.id,
                approved: f.approved,
                available: f.available,
                denied: f.denied ? true : null,
                requestedDate: `2026-12-23T20:${String(f.id).padStart(2, '0')}:00Z`,
                requestedUser: { id: `u-${f.owner}`, userName: f.owner },
                seasonRequests: [
                  {
                    seasonNumber: 1,
                    episodes: [
                      { episodeNumber: 1, available: f.available || f.partlyAvailable === true },
                      { episodeNumber: 2, available: f.available },
                    ],
                  },
                ],
              },
            ],
          })),
        );
      }
      if (
        method === 'DELETE' &&
        (url.pathname.startsWith('/api/v1/Request/movie/') ||
          url.pathname.startsWith('/api/v1/Request/tv/child/'))
      ) {
        deleted.push(url.pathname);
        return json({ result: true });
      }
      return json({ error: 'not found' }, 404);
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      OMBI_URL,
      OMBI_API_KEY: OMBI_KEY,
    });
    const database = openDatabase(':memory:');
    db = database;

    const mk = (plexUserId: string, username: string, role: 'user' | 'admin') => {
      const user = upsertUser(database, { plexUserId, username, email: null, thumb: null, role });
      const s = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      return {
        user,
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`,
          [CSRF_HEADER_NAME]: s.csrfToken,
        },
      };
    };

    const alice = mk('9001', 'alice', 'user');
    const boss = mk('9004', 'boss', 'admin');
    vi.stubGlobal('fetch', fetchImpl);
    const server = await buildApp({
      config,
      db: database,
      logger: false,
      startBackgroundWorkers: false,
    });
    app = server;
    return { server, alice, boss, deleted };
  }

  it('matches list canCancel to DELETE outcome for every status x role x ownership and blocks requester deleting declined', async () => {
    const { server, alice, boss } = await setup();

    // 1. Regular user (alice)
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
      const encodedId = encodeOmbiRequestId(f.mediaType, f.id);
      const listed = aliceMap.get(encodedId);
      const recent = aliceRecentMap.get(`ombi:${encodedId}`);
      const isPending = !f.approved && !f.available && !f.denied;
      const expectedCanCancel = f.owner === 'alice' && isPending;

      if (f.owner === 'alice') {
        expect(listed?.canCancel, `alice list ${f.label}`).toBe(expectedCanCancel);
        expect(listed?.cancelRemovesRecordOnly, `alice list ${f.label}`).toBe(false);
        expect(listed?.requestedByViewer, `alice list ${f.label}`).toBe(true);

        expect(recent?.canCancel, `alice recent ${f.label}`).toBe(expectedCanCancel);
        expect(recent?.cancelRemovesRecordOnly, `alice recent ${f.label}`).toBe(false);
        expect(recent?.requestedByViewer, `alice recent ${f.label}`).toBe(true);
      } else {
        expect(listed, f.label).toBeUndefined();
        expect(recent, `recent ${f.label}`).toBeUndefined();
      }

      const domainDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/media/requests/${encodedId}`,
        headers: alice.headers,
      });
      const genericDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/item/ombi/ombi:${encodedId}`,
        headers: alice.headers,
      });
      expect(domainDel.statusCode === 200, `alice domain DELETE ${f.label}`).toBe(expectedCanCancel);
      expect(genericDel.statusCode === 200, `alice generic DELETE ${f.label}`).toBe(expectedCanCancel);
      if (!expectedCanCancel) {
        const refused = f.owner === 'alice' ? 403 : 404;
        expect(domainDel.statusCode, `alice domain ${f.label}`).toBe(refused);
        expect(genericDel.statusCode, `alice generic ${f.label}`).toBe(refused);
      }
    }

    // 2. Admin (boss)
    const adminList = SeerrRequestsListResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/media/requests?scope=all',
          headers: boss.headers,
        })
      ).json(),
    );
    const adminRecent = RecentRequestsResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/requests/recent',
          headers: boss.headers,
        })
      ).json(),
    );
    const adminMap = new Map(adminList.requests.map((r) => [r.id, r]));
    const adminRecentMap = new Map(adminRecent.items.map((r) => [r.id, r]));

    for (const f of FIXTURES) {
      const encodedId = encodeOmbiRequestId(f.mediaType, f.id);
      const listed = adminMap.get(encodedId);
      const recent = adminRecentMap.get(`ombi:${encodedId}`);
      const isPending = !f.approved && !f.available && !f.denied;
      const isAvailOrPartial = f.available || (f.approved && f.partlyAvailable === true);
      const expectedCanCancel = !isAvailOrPartial;
      const expectedRecordOnly = expectedCanCancel && !isPending;

      expect(listed?.canCancel, `admin list ${f.label}`).toBe(expectedCanCancel);
      expect(listed?.cancelRemovesRecordOnly, `admin list ${f.label}`).toBe(expectedRecordOnly);
      expect(listed?.requestedByViewer, `admin list ${f.label}`).toBe(false);

      expect(recent?.canCancel, `admin recent ${f.label}`).toBe(expectedCanCancel);
      expect(recent?.cancelRemovesRecordOnly, `admin recent ${f.label}`).toBe(expectedRecordOnly);
      expect(recent?.requestedByViewer, `admin recent ${f.label}`).toBe(false);

      const domainDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/media/requests/${encodedId}`,
        headers: boss.headers,
      });
      const genericDel = await server.inject({
        method: 'DELETE',
        url: `/api/requests/item/ombi/ombi:${encodedId}`,
        headers: boss.headers,
      });
      expect(domainDel.statusCode === 200, `admin domain DELETE ${f.label}`).toBe(listed?.canCancel);
      expect(genericDel.statusCode === 200, `admin generic DELETE ${f.label}`).toBe(recent?.canCancel);
      if (!expectedCanCancel) {
        expect(domainDel.statusCode, `admin domain 403 ${f.label}`).toBe(403);
        expect(genericDel.statusCode, `admin generic 403 ${f.label}`).toBe(403);
      }
    }
  });
});
