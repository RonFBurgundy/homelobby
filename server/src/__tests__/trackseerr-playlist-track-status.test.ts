import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  MusicPlaylistsResponseSchema,
  MusicPlaylistTracksResponseSchema,
  type MusicPlaylistTrack,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createTrackseerrClient } from '../providers/index.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

describe('TrackSeerr per-track playlist availability', () => {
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

  async function setupApp(
    trackseerrFetch: typeof fetch,
  ): Promise<{ app: FastifyInstance; cookieHeader: string; csrfToken: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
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
      trackseerr: createTrackseerrClient({ config, fetchImpl: trackseerrFetch }),
      logger: false,
    });
    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  async function fetchTracks(
    upstreamTracks: unknown,
    extra: Record<string, unknown> = {},
  ): Promise<ReturnType<typeof MusicPlaylistTracksResponseSchema.parse>> {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/playlists/pl-1/tracks')) {
        return new Response(JSON.stringify({ tracks: upstreamTracks, ...extra }), {
          status: 200,
          headers: JSON_HEADERS,
        });
      }
      return new Response('{}', { status: 404 });
    });
    const { app: server, cookieHeader } = await setupApp(trackseerrFetch);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/playlists/pl-1/tracks',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    return MusicPlaylistTracksResponseSchema.parse(res.json());
  }

  it('maps every status and monitor state to availability, requestState and requestable', async () => {
    const body = await fetchTracks(
      [
        { position: 1, title: 'A', artist: 'x', album: '', status: 'matched' },
        { position: 2, title: 'B', artist: 'x', album: '', status: 'pending' },
        { position: 3, title: 'C', artist: 'x', album: '', status: 'ignored' },
        { position: 4, title: 'D', artist: 'x', album: '', status: 'missing', monitor_state: 'not_monitored' },
        { position: 5, title: 'E', artist: 'x', album: '', status: 'missing', monitor_state: 'monitored' },
        { position: 6, title: 'F', artist: 'x', album: '', status: 'missing', monitor_state: 'requested' },
        { position: 7, title: 'G', artist: 'x', album: '', status: 'missing', monitor_state: 'grabbed' },
        { position: 8, title: 'H', artist: 'x', album: '', status: 'missing' },
        { position: 9, title: 'I', artist: 'x', album: '', status: 'matched', monitor_state: 'grabbed' },
        { position: 10, title: 'J', artist: 'x', album: '', status: 'bogus' },
      ],
      { total: 10, missing: 5, synced: true },
    );
    const byTitle = new Map<string, MusicPlaylistTrack>(body.tracks.map((t) => [t.title, t]));
    const pick = (title: string): Pick<MusicPlaylistTrack, 'availability' | 'requestState' | 'requestable'> => {
      const t = byTitle.get(title);
      if (!t) throw new Error(`missing track ${title}`);
      return { availability: t.availability, requestState: t.requestState, requestable: t.requestable };
    };
    expect(pick('A')).toEqual({ availability: 'available', requestState: null, requestable: false });
    expect(pick('B')).toEqual({ availability: 'pending', requestState: null, requestable: false });
    expect(pick('C')).toEqual({ availability: 'ignored', requestState: null, requestable: false });
    expect(pick('D')).toEqual({ availability: 'missing', requestState: 'not_requested', requestable: true });
    expect(pick('E')).toEqual({ availability: 'missing', requestState: 'requested', requestable: false });
    expect(pick('F')).toEqual({ availability: 'missing', requestState: 'requested', requestable: false });
    expect(pick('G')).toEqual({ availability: 'missing', requestState: 'downloading', requestable: false });
    expect(pick('H')).toEqual({ availability: 'missing', requestState: null, requestable: true });
    expect(pick('I')).toEqual({ availability: 'available', requestState: null, requestable: false });
    expect(pick('J')).toEqual({ availability: 'pending', requestState: null, requestable: false });
    expect(byTitle.get('D')?.position).toBe(4);
    expect(body.total).toBe(10);
    expect(body.missing).toBe(5);
    expect(body.synced).toBe(true);
  });

  it('falls back to tracks_json as pending and non-requestable, and logs the upstream failure', async () => {
    const warn = vi.fn();
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/playlists/pl-1/tracks')) {
        return new Response(JSON.stringify({ detail: 'boom' }), { status: 500, headers: JSON_HEADERS });
      }
      if (url.endsWith('/api/playlists')) {
        return new Response(
          JSON.stringify([
            {
              id: 'pl-1',
              name: 'Mix',
              tracks_json: JSON.stringify([{ title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun' }]),
            },
          ]),
          { status: 200, headers: JSON_HEADERS },
        );
      }
      return new Response('{}', { status: 404 });
    });
    const config = loadConfig({
      NODE_ENV: 'test',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    const client = createTrackseerrClient({ config, fetchImpl: trackseerrFetch, logger: { warn } });
    const result = await client.getPlaylistTracks(
      { id: 1, plexUserId: '55501', authProvider: 'plex', subject: null, username: 'alice', email: null, thumb: null, role: 'user' },
      'pl-1',
    );
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0]).toMatchObject({
      title: 'Nightcall',
      position: null,
      availability: 'pending',
      requestState: null,
      requestable: false,
    });
    expect(result.total).toBeNull();
    expect(result.missing).toBeNull();
    expect(result.synced).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ playlistId: 'pl-1' });
  });

  async function listPlaylistCounts(
    serverStates: unknown,
  ): Promise<{ missingCount: number | null; availableCount: number | null }> {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/playlists')) {
        return new Response(
          JSON.stringify([{ id: 'pl-1', name: 'Mix', track_count: 4, server_states: serverStates }]),
          { status: 200, headers: JSON_HEADERS },
        );
      }
      return new Response('{}', { status: 404 });
    });
    const { app: server, cookieHeader } = await setupApp(trackseerrFetch);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/playlists',
      headers: { cookie: cookieHeader },
    });
    const parsed = MusicPlaylistsResponseSchema.parse(res.json());
    expect(parsed.playlists[0]?.trackCount).toBe(4);
    return {
      missingCount: parsed.playlists[0]?.missingCount ?? null,
      availableCount: parsed.playlists[0]?.availableCount ?? null,
    };
  }

  it('takes playlist counts from the single server state', async () => {
    expect(
      await listPlaylistCounts([{ server_id: 's', status: 'ok', matched: 3, missing: 1 }]),
    ).toEqual({ missingCount: 1, availableCount: 3 });
  });

  it('leaves playlist counts null when there are zero or several server states', async () => {
    expect(await listPlaylistCounts([])).toEqual({ missingCount: null, availableCount: null });
  });

  it('leaves playlist counts null for several server states', async () => {
    expect(
      await listPlaylistCounts([
        { server_id: 'a', matched: 3, missing: 1 },
        { server_id: 'b', matched: 2, missing: 2 },
      ]),
    ).toEqual({ missingCount: null, availableCount: null });
  });

  it('logs a warning without the payload when tracks_json is corrupt', async () => {
    const warn = vi.fn();
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/playlists')) {
        return new Response(
          JSON.stringify([{ id: 'pl-1', name: 'Mix', tracks_json: '{not json SECRET-TITLE' }]),
          { status: 200, headers: JSON_HEADERS },
        );
      }
      return new Response('{}', { status: 404 });
    });
    const config = loadConfig({
      NODE_ENV: 'test',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    const client = createTrackseerrClient({ config, fetchImpl: trackseerrFetch, logger: { warn } });
    const playlists = await client.listPlaylists({
      id: 1, plexUserId: '55501', authProvider: 'plex', subject: null, username: 'alice', email: null, thumb: null, role: 'user',
    });
    expect(playlists.playlists[0]?.trackCount).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls[0])).not.toContain('SECRET-TITLE');
  });

  it('returns 409 when TrackSeerr refuses a request for a track already present or requested', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/requests')) {
        return new Response(JSON.stringify({ detail: 'Already in your library' }), {
          status: 409,
          headers: JSON_HEADERS,
        });
      }
      return new Response('{}', { status: 404 });
    });
    const { app: server, cookieHeader, csrfToken } = await setupApp(trackseerrFetch);
    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/music',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { itemType: 'track', title: 'Nightcall', artist: 'Kavinsky' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'This track is already available or has already been requested',
    });
  });

  it('still returns 502 for other upstream failures on a single request', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ detail: 'down' }), { status: 500, headers: JSON_HEADERS }),
    );
    const { app: server, cookieHeader, csrfToken } = await setupApp(trackseerrFetch);
    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/music',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { itemType: 'track', title: 'Nightcall', artist: 'Kavinsky' },
    });
    expect(res.statusCode).toBe(502);
  });
});
