import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { PlexPlaylistItemsResponseSchema, PlexPlaylistsResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const LIST_URL = '/api/requests/music/plex-playlists';

describe('Plex playlists (read-only)', () => {
  const apps: FastifyInstance[] = [];
  const dbs: Database.Database[] = [];

  afterEach(async () => {
    for (const a of apps.splice(0)) {
      await a.close();
    }
    for (const d of dbs.splice(0)) {
      d.close();
    }
  });

  async function setup(fetchImpl: typeof fetch) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: '',
      SEERR_API_KEY: '',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    const db = openDatabase(':memory:');
    dbs.push(db);
    const user = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config }),
      trackseerr: createTrackseerrClient({ config, fetchImpl }),
      logger: false,
    });
    apps.push(app);
    return { app, headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` } };
  }

  function upstream(status: number, body: unknown): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS }),
      );
  }

  function calledUrl(mock: ReturnType<typeof vi.fn<typeof fetch>>): URL {
    const first = mock.mock.calls[0];
    if (!first) {
      throw new Error('upstream was not called');
    }
    const input = first[0];
    return new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  }

  it('maps upstream summaries and drops owner/ignored/plex_user fields', async () => {
    const fetchMock = upstream(200, [
      {
        rating_key: '1001',
        title: ' Road Trip ',
        kind: 'regular',
        owner: 'user',
        ignored: false,
        track_count: 12,
        duration_ms: 3600000,
        thumb_url: null,
        updated_at: '2026-01-02T03:04:05Z',
        trackseerr_playlist_id: 'x',
        plex_user: 'alice',
      },
      { rating_key: 'not-a-number', title: 'Bad', kind: 'regular', track_count: 1, duration_ms: 1 },
    ]);
    const { app: server, headers } = await setup(fetchMock);
    const res = await server.inject({ method: 'GET', url: LIST_URL, headers });
    expect(res.statusCode).toBe(200);
    const body = PlexPlaylistsResponseSchema.parse(res.json());
    expect(body.configured).toBe(true);
    expect(body.playlists).toEqual([
      {
        ratingKey: '1001',
        title: 'Road Trip',
        kind: 'regular',
        trackCount: 12,
        durationMs: 3600000,
        thumbUrl: null,
        updatedAt: '2026-01-02T03:04:05Z',
      },
    ]);
    expect(res.body).not.toContain('plex_user');
    expect(res.body).not.toContain('owner');
  });

  it('never forwards user or include_ignored upstream, even if the client sends them', async () => {
    const fetchMock = upstream(200, []);
    const { app: server, headers } = await setup(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: `${LIST_URL}?user=bob&include_ignored=true`,
      headers,
    });
    expect(res.statusCode).toBe(200);
    const url = calledUrl(fetchMock);
    expect(url.pathname).toBe('/api/plex-playlists');
    expect(url.searchParams.has('user')).toBe(false);
    expect(url.searchParams.has('include_ignored')).toBe(false);

    const itemsMock = upstream(200, []);
    const second = await setup(itemsMock);
    await second.app.inject({
      method: 'GET',
      url: `${LIST_URL}/1001/items?user=bob`,
      headers: second.headers,
    });
    const itemsUrl = calledUrl(itemsMock);
    expect(itemsUrl.pathname).toBe('/api/plex-playlists/1001/items');
    expect(itemsUrl.searchParams.has('user')).toBe(false);
  });

  it('never returns Plex token URLs for thumbs', async () => {
    const fetchMock = upstream(200, [
      {
        rating_key: '7',
        title: 'T',
        kind: 'regular',
        track_count: 1,
        duration_ms: 1000,
        thumb_url: 'http://plex.local:32400/library/metadata/7/thumb?X-Plex-Token=SECRET',
      },
    ]);
    const { app: server, headers } = await setup(fetchMock);
    const res = await server.inject({ method: 'GET', url: LIST_URL, headers });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('X-Plex-Token');
    expect(res.body).not.toContain('SECRET');
    expect(res.json<{ playlists: Array<{ thumbUrl: string | null }> }>().playlists[0]?.thumbUrl).toBeNull();
  });

  it('maps upstream 503 to configured:false', async () => {
    const { app: server, headers } = await setup(upstream(503, { detail: 'Plex is not configured' }));
    const res = await server.inject({ method: 'GET', url: LIST_URL, headers });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ configured: false, playlists: [] });
  });

  it('maps items, caps at 500, and maps upstream 404 and 500', async () => {
    const many = Array.from({ length: 600 }, (_, i) => ({
      playlist_item_id: i + 1,
      rating_key: String(i),
      title: `Song ${i}`,
      artist: 'A',
      album: 'B',
      duration_ms: 1000,
    }));
    const ok = await setup(upstream(200, many));
    const res = await ok.app.inject({ method: 'GET', url: `${LIST_URL}/55/items`, headers: ok.headers });
    expect(res.statusCode).toBe(200);
    const body = PlexPlaylistItemsResponseSchema.parse(res.json());
    expect(body.items).toHaveLength(500);
    expect(body.items[0]).toEqual({ id: '1', title: 'Song 0', artist: 'A', album: 'B', durationMs: 1000 });
    const missing = await setup(upstream(404, { detail: 'Playlist not found' }));
    const r404 = await missing.app.inject({ method: 'GET', url: `${LIST_URL}/55/items`, headers: missing.headers });
    expect(r404.statusCode).toBe(404);
    const broken = await setup(upstream(500, { detail: 'boom' }));
    const r502 = await broken.app.inject({ method: 'GET', url: `${LIST_URL}/55/items`, headers: broken.headers });
    expect(r502.statusCode).toBe(502);
  });

  it('rejects a non-numeric rating key with 400 without calling upstream', async () => {
    const fetchMock = upstream(200, []);
    const { app: server, headers } = await setup(fetchMock);
    const res = await server.inject({ method: 'GET', url: `${LIST_URL}/abc/items`, headers });
    expect(res.statusCode).toBe(400);
    const long = await server.inject({ method: 'GET', url: `${LIST_URL}/${'1'.repeat(21)}/items`, headers });
    expect(long.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires a session', async () => {
    const { app: server } = await setup(upstream(200, []));
    expect((await server.inject({ method: 'GET', url: LIST_URL })).statusCode).toBe(401);
    expect((await server.inject({ method: 'GET', url: `${LIST_URL}/1/items` })).statusCode).toBe(401);
  });
});
