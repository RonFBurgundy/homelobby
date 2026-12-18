import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { CreateMusicBatchResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const URL_PATH = '/api/requests/music/requests/batch';

function item(n: number): Record<string, unknown> {
  return { itemType: 'track', title: `Song ${n}`, artist: 'Artist', album: 'Album' };
}

describe('POST /api/requests/music/requests/batch', () => {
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

  async function setup(fetchImpl: typeof fetch, configured = true) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: '',
      SEERR_API_KEY: '',
      TRACKSEERR_URL: configured ? 'http://192.168.1.10:5251' : '',
      TRACKSEERR_API_KEY: configured ? 'trackseerr-secret-key' : '',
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
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config }),
      trackseerr: createTrackseerrClient({ config, fetchImpl }),
      logger: false,
    });
    return {
      app,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
        [CSRF_HEADER_NAME]: session.csrfToken,
      } as Record<string, string>,
      cookieOnly: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    };
  }

  function upstream(status: number, body: unknown): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS }),
      );
  }

  it('sends the single-create field mapping upstream in snake_case', async () => {
    const fetchMock = upstream(201, { created: [], count: 2 });
    const { app: server, headers } = await setup(fetchMock);
    const res = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers,
      payload: {
        requests: [
          { itemType: 'track', title: 'A', artist: 'X', album: 'Alb' },
          { itemType: 'album', title: 'B', artist: 'Y' },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(CreateMusicBatchResponseSchema.parse(res.json())).toEqual({
      ok: true,
      requested: 2,
      skipped: 0,
    });
    const [calledUrl, init] = fetchMock.mock.calls[0] ?? [];
    expect(new URL(String(calledUrl)).pathname).toBe('/api/requests/batch');
    expect(init?.method).toBe('POST');
    const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(Object.keys(sent)).toEqual(['requests']);
    expect(sent['requests']).toEqual([
      {
        item_type: 'track',
        title: 'A',
        artist: 'X',
        album: 'Alb',
        cover_url: null,
        release_date: null,
        foreign_id: null,
      },
      {
        item_type: 'album',
        title: 'B',
        artist: 'Y',
        album: 'B',
        cover_url: null,
        release_date: null,
        foreign_id: null,
      },
    ]);
    const reqHeaders = init?.headers as Record<string, string>;
    expect(reqHeaders['X-Api-User']).toBe('55501');
  });

  it('rejects 51 items with 400 and makes no upstream call', async () => {
    const fetchMock = upstream(201, { count: 51 });
    const { app: server, headers } = await setup(fetchMock);
    const res = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers,
      payload: { requests: Array.from({ length: 51 }, (_, i) => item(i)) },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'Invalid batch request' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects empty batches and unknown keys (no kind or user id)', async () => {
    const fetchMock = upstream(201, { count: 1 });
    const { app: server, headers } = await setup(fetchMock);
    const empty = await server.inject({ method: 'POST', url: URL_PATH, headers, payload: { requests: [] } });
    expect(empty.statusCode).toBe(400);
    const extra = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers,
      payload: { requests: [item(1)], kind: 'discography' },
    });
    expect(extra.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires CSRF', async () => {
    const fetchMock = upstream(201, { count: 1 });
    const { app: server, cookieOnly } = await setup(fetchMock);
    const res = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers: cookieOnly,
      payload: { requests: [item(1)] },
    });
    expect(res.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports requested and skipped from upstream count', async () => {
    const { app: server, headers } = await setup(upstream(201, { created: [], count: 3 }));
    const res = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers,
      payload: { requests: [1, 2, 3, 4, 5].map(item) },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ ok: true, requested: 3, skipped: 2 });
  });

  it.each([403, 429])('maps upstream %i to 429 quota error', async (status) => {
    const { app: server, headers } = await setup(upstream(status, { detail: 'quota' }));
    const res = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers,
      payload: { requests: [item(1)] },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: 'Request quota reached' });
  });

  it('maps other upstream failures to 502', async () => {
    const { app: server, headers } = await setup(upstream(500, { detail: 'boom' }));
    const res = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers,
      payload: { requests: [item(1)] },
    });
    expect(res.statusCode).toBe(502);
  });

  it('returns 503 when TrackSeerr is not configured', async () => {
    const fetchMock = upstream(201, { count: 1 });
    const { app: server, headers } = await setup(fetchMock, false);
    const res = await server.inject({
      method: 'POST',
      url: URL_PATH,
      headers,
      payload: { requests: [item(1)] },
    });
    expect(res.statusCode).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
