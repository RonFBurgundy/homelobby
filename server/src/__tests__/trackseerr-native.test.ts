import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  MusicAccountResponseSchema,
  MusicDetailResponseSchema,
  MusicForMeResponseSchema,
  MusicPlaylistsResponseSchema,
  MusicPlaylistTracksResponseSchema,
  MusicRequestsListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createTrackseerrClient } from '../providers/index.js';

describe('TrackSeerr near-native /api/requests/music/* routes', () => {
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

  async function setupApp(opts: {
    readonly trackseerrFetch?: typeof fetch;
    readonly role?: 'user' | 'admin';
    readonly plexUserId?: string;
  }): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: opts.plexUserId ?? '55501',
      username: opts.role === 'admin' ? 'adminuser' : 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: opts.role ?? 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      logger: false,
    });

    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('parses /api/requests/music/for-me, drops empty rows, and rewrites relative cover URLs', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/discovery/for-me')) {
        return new Response(
          JSON.stringify({
            rows: [
              {
                key: 'recent',
                title: 'Recently Played',
                kind: 'albums',
                items: [
                  {
                    id: 'alb-1',
                    item_type: 'album',
                    title: 'Random Access Memories',
                    artist: 'Daft Punk',
                    cover_url: '/api/library/42/cover',
                    artist_discovery_id: 'art-1',
                    album_discovery_id: 'alb-1',
                  },
                ],
              },
              {
                key: 'shows',
                title: 'Live Shows',
                kind: 'shows',
                items: [],
              },
            ],
            setup: { has_picks: false, has_listens: false, listenbrainz_connected: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/for-me',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const parsed = MusicForMeResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.setup).toEqual({
      hasPicks: false,
      hasListens: false,
      listenbrainzConnected: true,
    });
    expect(parsed.rows[0]?.items[0]?.coverUrl).toBe(
      `/api/requests/music/cover?path=${encodeURIComponent('/api/library/42/cover')}`,
    );
    expect(parsed.rows[0]?.items[0]?.artistDiscoveryId).toBe('art-1');
    expect(parsed.rows[0]?.items[0]?.albumDiscoveryId).toBe('alb-1');
  });

  it('for-me setup is camelCased when present and null when TrackSeerr omits it', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response(JSON.stringify({ rows: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/for-me',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    expect(MusicForMeResponseSchema.parse(res.json()).setup).toBeNull();
  });

  it('proxies valid /api/library/ covers and rejects traversal or disallowed paths with 404', async () => {
    const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/library/42/cover')) {
        return new Response(imageBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });

    const okRes = await server.inject({
      method: 'GET',
      url: `/api/requests/music/cover?path=${encodeURIComponent('/api/library/42/cover')}`,
      headers: { cookie: cookieHeader },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['content-type']).toBe('image/png');
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
    expect(okRes.headers['cache-control']).toBe('private, max-age=3600');
    expect(okRes.rawPayload).toEqual(imageBytes);

    const traversalRes = await server.inject({
      method: 'GET',
      url: `/api/requests/music/cover?path=${encodeURIComponent('/api/library/../settings')}`,
      headers: { cookie: cookieHeader },
    });
    expect(traversalRes.statusCode).toBe(404);

    const disallowedRes = await server.inject({
      method: 'GET',
      url: `/api/requests/music/cover?path=${encodeURIComponent('/api/settings')}`,
      headers: { cookie: cookieHeader },
    });
    expect(disallowedRes.statusCode).toBe(404);
    expect(trackseerrFetch).toHaveBeenCalledTimes(1);
  });

  it('fetches album and artist details via /api/requests/music/detail/:kind/:id', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/discovery/album/alb-1')) {
        return new Response(
          JSON.stringify({
            id: 'alb-1',
            title: 'Discovery',
            artist: 'Daft Punk',
            artist_id: 'art-1',
            cover_url: '/api/discovery/cover/alb-1',
            release_date: '2001-03-12',
            status: 'available',
            tracks: [
              { id: 'trk-1', title: 'One More Time', track_number: 1, duration_seconds: 320, status: 'available' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/discovery/artist/art-1')) {
        return new Response(
          JSON.stringify({
            id: 'art-1',
            name: 'Daft Punk',
            cover_url: 'https://cdn.example.com/daft.jpg',
            top_tracks: [{ id: 'trk-1', title: 'One More Time', track_number: 1, duration: 320 }],
            albums: [
              {
                id: 'alb-1',
                item_type: 'album',
                title: 'Discovery',
                artist: 'Daft Punk',
                cover_url: '/api/library/1/cover',
              },
            ],
            singles_eps: [
              {
                id: 'ep-1',
                item_type: 'album',
                title: 'Burnin’',
                artist: 'Daft Punk',
                cover_url: '/api/library/2/cover',
              },
            ],
            compilations: [
              {
                id: 'alb-1',
                item_type: 'album',
                title: 'Discovery',
                artist: 'Daft Punk',
                cover_url: '/api/library/1/cover',
              },
              {
                id: 'comp-1',
                item_type: 'album',
                title: 'Musique Vol. 1',
                artist: 'Daft Punk',
                cover_url: '/api/library/3/cover',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });

    const albumRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/detail/album/alb-1',
      headers: { cookie: cookieHeader },
    });
    expect(albumRes.statusCode).toBe(200);
    const album = MusicDetailResponseSchema.parse(albumRes.json());
    expect(album.kind).toBe('album');
    expect(album.artistDiscoveryId).toBe('art-1');
    expect(album.tracks).toHaveLength(1);
    expect(album.tracks[0]?.durationSeconds).toBe(320);

    const artistRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/detail/artist/art-1',
      headers: { cookie: cookieHeader },
    });
    expect(artistRes.statusCode).toBe(200);
    const artist = MusicDetailResponseSchema.parse(artistRes.json());
    expect(artist.kind).toBe('artist');
    expect(artist.albums.map((item) => item.id)).toEqual(['alb-1', 'ep-1', 'comp-1']);
    expect(artist.tracks).toHaveLength(1);
  });

  it('derives a request group from batch or trigger fields', async () => {
    const sample = [
      { id: 'g-1', user_id: '55501', item_type: 'track', title: 'A', artist: 'X', status: 'pending', batch_id: 'b9', batch_kind: 'playlist_import', trigger_label: 'Road Trip' },
      { id: 'g-2', user_id: '55501', item_type: 'track', title: 'B', artist: 'X', status: 'pending', trigger: 'playlist', trigger_ref: 'pl1' },
      { id: 'g-3', user_id: '55501', item_type: 'track', title: 'C', artist: 'X', status: 'pending', foreign_id: 'deezer:track:3' },
    ];
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/requests')) {
        return new Response(JSON.stringify({ requests: sample }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/requests',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const list = MusicRequestsListResponseSchema.parse(res.json());
    const byId = new Map(list.requests.map((r) => [r.id, r.group]));
    expect(byId.get('g-1')).toEqual({ id: 'batch:b9', kind: 'playlist_import', label: 'Road Trip' });
    expect(byId.get('g-2')).toEqual({ id: 'playlist:pl1', kind: 'playlist', label: null });
    expect(byId.get('g-3')).toBeNull();
    // The catalogue id is passed through so the request row can open its title window.
    const catalogueIds = new Map(list.requests.map((r) => [r.id, r.foreignId]));
    expect(catalogueIds.get('g-3')).toBe('deezer:track:3');
    expect(catalogueIds.get('g-1')).toBeUndefined();
  });

  it('enforces user-scoped mine requests even for admins, exposes admin-only trackseerrUrl, lets admins cancel any request, and returns 404 for removed admin action route', async () => {
    const deletedIds: string[] = [];
    const sampleRequests = [
      { id: 'req-1', user_id: '55501', item_type: 'album', title: 'Discovery', artist: 'Daft Punk', status: 'pending' },
      { id: 'req-2', user_id: '99999', item_type: 'album', title: 'Homework', artist: 'Daft Punk', status: 'pending' },
      { id: 'req-3', user_id: '10001', item_type: 'album', title: 'Alive 2007', artist: 'Daft Punk', status: 'pending' },
    ];

    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (new URL(url).pathname === '/api/requests' && method === 'GET') {
        return new Response(JSON.stringify({ requests: sampleRequests }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'DELETE' && url.includes('/api/requests/')) {
        const id = url.split('/').pop() ?? '';
        deletedIds.push(id);
        return new Response(null, { status: 204 });
      }
      if (new URL(url).pathname === '/api/users/me') {
        // Only asked for the Home Lobby admin, who is also an admin on TrackSeerr.
        return new Response(JSON.stringify({ is_admin: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    // Non-admin user
    const userSession = await setupApp({ trackseerrFetch, role: 'user', plexUserId: '55501' });
    const userListRes = await userSession.app.inject({
      method: 'GET',
      url: '/api/requests/music/requests?scope=all',
      headers: { cookie: userSession.cookieHeader },
    });
    expect(userListRes.statusCode).toBe(200);
    const userList = MusicRequestsListResponseSchema.parse(userListRes.json());
    expect(userList.scope).toBe('mine');
    expect(userList.trackseerrUrl).toBeNull();
    expect(userList.requests).toHaveLength(1);
    expect(userList.requests[0]?.id).toBe('req-1');

    // Non-admin cannot delete another user's request
    const forbiddenDel = await userSession.app.inject({
      method: 'DELETE',
      url: '/api/requests/music/requests/req-2',
      headers: { cookie: userSession.cookieHeader, [CSRF_HEADER_NAME]: userSession.csrfToken },
    });
    expect(forbiddenDel.statusCode).toBe(404);

    // Non-admin can delete own request
    const ownDel = await userSession.app.inject({
      method: 'DELETE',
      url: '/api/requests/music/requests/req-1',
      headers: { cookie: userSession.cookieHeader, [CSRF_HEADER_NAME]: userSession.csrfToken },
    });
    expect(ownDel.statusCode).toBe(200);

    // Close first app before setting up admin
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;

    // Admin default scope is 'mine', receives trackseerrUrl, and can delete another user's request
    const adminSession = await setupApp({ trackseerrFetch, role: 'admin', plexUserId: '10001' });
    const adminDefaultRes = await adminSession.app.inject({
      method: 'GET',
      url: '/api/requests/music/requests',
      headers: { cookie: adminSession.cookieHeader },
    });
    expect(adminDefaultRes.statusCode).toBe(200);
    const adminDefaultList = MusicRequestsListResponseSchema.parse(adminDefaultRes.json());
    expect(adminDefaultList.scope).toBe('mine');
    expect(adminDefaultList.trackseerrUrl).toBe('http://192.168.1.10:5251');
    expect(adminDefaultList.requests).toHaveLength(1);
    expect(adminDefaultList.requests[0]?.id).toBe('req-3');
    expect(adminDefaultList.requests[0]?.requestedByViewer).toBe(true);

    // Admin with scope=all sees all requests, with requestedByViewer set per record
    const adminListRes = await adminSession.app.inject({
      method: 'GET',
      url: '/api/requests/music/requests?scope=all',
      headers: { cookie: adminSession.cookieHeader },
    });
    expect(adminListRes.statusCode).toBe(200);
    const adminList = MusicRequestsListResponseSchema.parse(adminListRes.json());
    expect(adminList.scope).toBe('all');
    expect(adminList.trackseerrUrl).toBe('http://192.168.1.10:5251');
    expect(adminList.requests).toHaveLength(3);
    expect(adminList.requests.find((r) => r.id === 'req-3')?.requestedByViewer).toBe(true);
    expect(adminList.requests.find((r) => r.id === 'req-1')?.requestedByViewer).toBe(false);

    const adminOtherDel = await adminSession.app.inject({
      method: 'DELETE',
      url: '/api/requests/music/requests/req-2',
      headers: { cookie: adminSession.cookieHeader, [CSRF_HEADER_NAME]: adminSession.csrfToken },
    });
    expect(adminOtherDel.statusCode).toBe(200);

    const adminOwnDel = await adminSession.app.inject({
      method: 'DELETE',
      url: '/api/requests/music/requests/req-3',
      headers: { cookie: adminSession.cookieHeader, [CSRF_HEADER_NAME]: adminSession.csrfToken },
    });
    expect(adminOwnDel.statusCode).toBe(200);
    expect(deletedIds).toEqual(['req-1', 'req-2', 'req-3']);

    // Removed admin action route returns 404
    const removedApprove = await adminSession.app.inject({
      method: 'POST',
      url: '/api/admin/requests/music/requests/req-2/approve',
      headers: { cookie: adminSession.cookieHeader, [CSRF_HEADER_NAME]: adminSession.csrfToken },
    });
    expect(removedApprove.statusCode).toBe(404);
  });

  it('lists playlists with tracks_json count and fetches playlist tracks', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/playlists')) {
        return new Response(
          JSON.stringify([
            {
              id: 'pl-1',
              name: 'Late Night Synth',
              service: 'spotify',
              description: 'Synthwave classics',
              poster_url: '/api/library/pl-1/poster',
              enabled: true,
              tracks_json: JSON.stringify([
                { title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun' },
                { title: 'Resonance', artist: 'HOME', album: 'Odyssey' },
              ]),
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/playlists/pl-1/tracks')) {
        return new Response(
          JSON.stringify({
            tracks: [{ title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });

    const listRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/playlists',
      headers: { cookie: cookieHeader },
    });
    expect(listRes.statusCode).toBe(200);
    const playlists = MusicPlaylistsResponseSchema.parse(listRes.json());
    expect(playlists.playlists).toHaveLength(1);
    expect(playlists.playlists[0]?.trackCount).toBe(2);

    const tracksRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/playlists/pl-1/tracks',
      headers: { cookie: cookieHeader },
    });
    expect(tracksRes.statusCode).toBe(200);
    const tracks = MusicPlaylistTracksResponseSchema.parse(tracksRes.json());
    expect(tracks.playlistId).toBe('pl-1');
    expect(tracks.tracks).toHaveLength(1);
    expect(tracks.tracks[0]?.title).toBe('Nightcall');
  });

  it('returns account summary counts even when /api/account returns 401', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/account')) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/requests')) {
        return new Response(
          JSON.stringify({
            requests: [
              { id: 'r1', user_id: '55501', item_type: 'album', title: 'A', artist: 'X', status: 'available' },
              { id: 'r2', user_id: '55501', item_type: 'album', title: 'B', artist: 'Y', status: 'pending' },
              { id: 'r3', user_id: '99999', item_type: 'album', title: 'C', artist: 'Z', status: 'pending' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/playlists')) {
        return new Response(
          JSON.stringify([{ id: 'pl-1', name: 'Favorites', tracks_json: '[]' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/account',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const summary = MusicAccountResponseSchema.parse(res.json());
    expect(summary.configured).toBe(true);
    expect(summary.accountApiAvailable).toBe(false);
    expect(summary.totalRequests).toBe(2);
    expect(summary.availableRequests).toBe(1);
    expect(summary.pendingRequests).toBe(1);
    expect(summary.playlistCount).toBe(1);
  });
});
