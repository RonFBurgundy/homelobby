import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { SeerrRequestRecordSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

interface PutCall {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function rawRequest(
  id: number,
  overrides: { status?: number; mediaType?: string; ownerPlexId?: number; ownerId?: number } = {},
): Record<string, unknown> {
  return {
    id,
    status: overrides.status ?? 1,
    is4k: false,
    serverId: 3,
    profileId: 4,
    rootFolder: '/tv',
    createdAt: '2026-01-01T00:00:00.000Z',
    seasons: [{ seasonNumber: 1 }],
    media: {
      tmdbId: 1396,
      mediaType: overrides.mediaType ?? 'tv',
      status: 2,
      name: 'Breaking Bad',
      posterPath: '/bb.jpg',
      firstAirDate: '2008-01-20',
    },
    requestedBy: {
      id: overrides.ownerId ?? 9,
      plexId: overrides.ownerPlexId ?? 55501,
      plexUsername: 'alice',
    },
  };
}

describe('Seerr request season editing', () => {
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

  async function setup(): Promise<{
    puts: PutCall[];
    inject: (
      id: number,
      body: unknown,
      csrf?: boolean,
    ) => Promise<{ readonly statusCode: number; json(): unknown }>;
  }> {
    const puts: PutCall[] = [];
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url.includes('/api/v1/user')) {
        return jsonResponse({ results: [{ id: 9, plexId: 55501, plexUsername: 'alice' }] });
      }
      if (method === 'PUT') {
        puts.push({
          url,
          headers: init?.headers as Record<string, string>,
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return jsonResponse({ ...rawRequest(101), seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] });
      }
      if (url.endsWith('/api/v1/request/101')) return jsonResponse(rawRequest(101));
      if (url.endsWith('/api/v1/request/102')) return jsonResponse(rawRequest(102, { status: 2 }));
      if (url.endsWith('/api/v1/request/103')) {
        return jsonResponse(rawRequest(103, { mediaType: 'movie' }));
      }
      if (url.endsWith('/api/v1/request/201')) {
        return jsonResponse(rawRequest(201, { ownerId: 12, ownerPlexId: 99999 }));
      }
      return new Response('{}', { status: 404 });
    });

    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const server = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: seerrFetch }),
      logger: false,
    });
    app = server;
    return {
      puts,
      inject: (id, body, csrf = true) =>
        server.inject({
          method: 'PUT',
          url: `/api/requests/media/requests/${id}/seasons`,
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
            ...(csrf ? { [CSRF_HEADER_NAME]: session.csrfToken } : {}),
          },
          payload: body as object,
        }),
    };
  }

  it('updates seasons on an own pending TV request as the caller', async () => {
    const { puts, inject } = await setup();
    const res = await inject(101, { seasons: [2, 1, 2] });
    expect(res.statusCode).toBe(200);
    const record = SeerrRequestRecordSchema.parse(res.json());
    expect(record.seasons).toEqual([1, 2]);
    expect(record.mediaType).toBe('tv');
    expect(puts).toHaveLength(1);
    expect(puts[0]?.url).toContain('/api/v1/request/101');
    expect(puts[0]?.headers['X-API-User']).toBe('9');
    expect(puts[0]?.body).toEqual({
      mediaType: 'tv',
      seasons: [1, 2],
      is4k: false,
      serverId: 3,
      profileId: 4,
      rootFolder: '/tv',
    });
    expect(puts[0]?.body).not.toHaveProperty('userId');
  });

  it('returns 404 and never PUTs for another user\'s request', async () => {
    const { puts, inject } = await setup();
    const res = await inject(201, { seasons: [1] });
    expect(res.statusCode).toBe(404);
    expect(puts).toHaveLength(0);
  });

  it('returns 409 for a non-pending request', async () => {
    const { puts, inject } = await setup();
    const res = await inject(102, { seasons: [1] });
    expect(res.statusCode).toBe(409);
    expect(puts).toHaveLength(0);
  });

  it('returns 400 for a movie request', async () => {
    const { puts, inject } = await setup();
    const res = await inject(103, { seasons: [1] });
    expect(res.statusCode).toBe(400);
    expect(puts).toHaveLength(0);
  });

  it('rejects a missing CSRF token with 403', async () => {
    const { puts, inject } = await setup();
    const res = await inject(101, { seasons: [1] }, false);
    expect(res.statusCode).toBe(403);
    expect(puts).toHaveLength(0);
  });

  it('rejects empty or malformed seasons with 400', async () => {
    const { puts, inject } = await setup();
    expect((await inject(101, { seasons: [] })).statusCode).toBe(400);
    expect((await inject(101, { seasons: [0] })).statusCode).toBe(400);
    expect((await inject(101, { seasons: [1], extra: true })).statusCode).toBe(400);
    expect(puts).toHaveLength(0);
  });
});
