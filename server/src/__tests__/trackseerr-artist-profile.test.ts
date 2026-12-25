import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { MusicArtistProfileSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { artistImageCredit, normalizeArtistProfile } from '../providers/trackseerr.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const UPSTREAM_PROFILE = {
  artist: {
    name: 'Daft Punk',
    image_url: 'https://img.example/dp.jpg',
    discovery_id: '27',
    library_artist_id: 'lib-9',
    mbid: 'abc',
    link_confidence: 'high',
  },
  library: { artist_id: 'lib-9', monitored: true, album_count: 4, track_count: 40, track_file_count: 30 },
  top_tracks: [
    {
      id: 't1',
      title: 'One More Time',
      album: 'Discovery',
      duration: 320,
      preview_url: 'https://cdn.example/preview.mp3',
      status: 'none',
      request_id: null,
      request_status: null,
    },
    { id: null, title: 'No id', status: 'none' },
  ],
  discography: {
    albums: [
      {
        id: 'a1',
        title: 'Discovery',
        artist: 'Daft Punk',
        cover_url: 'https://img.example/d.jpg',
        release_date: '2001-03-12',
        record_type: 'album',
        status: 'partial',
        request_id: 'r1',
        request_status: 'pending',
        quality: 'FLAC',
        have_tracks: 3,
        total_tracks: 14,
        library_album_id: 'libalb-1',
        artist_discovery_id: '27',
      },
      { id: 'a1', title: 'Duplicate', status: 'none' },
      { title: 'No id' },
    ],
    singles_eps: [],
    compilations: [],
    library_only: [
      { title: 'Rare B-sides', year: 2009, status: 'available', library_album_id: 'libalb-2', quality: 'FLAC' },
    ],
  },
};

describe('normalizeArtistProfile', () => {
  it('whitelists the requester DTO and drops admin fields and previews', () => {
    const profile = normalizeArtistProfile(UPSTREAM_PROFILE);
    expect(profile).not.toBeNull();
    const serialized = JSON.stringify(profile);
    for (const forbidden of ['preview', 'library_artist_id', 'libraryArtistId', 'lib-9', 'libalb', 'quality', 'FLAC', 'link_confidence', 'mbid', '"library"']) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(profile?.artist).toEqual({
      name: 'Daft Punk',
      imageUrl: 'https://img.example/dp.jpg',
      imageCredit: null,
      discoveryId: '27',
    });
    expect(profile?.topTracks).toEqual([
      {
        id: 't1',
        title: 'One More Time',
        album: 'Discovery',
        durationSeconds: 320,
        status: 'none',
        requestId: null,
        requestStatus: null,
      },
    ]);
    expect(profile?.discography.albums).toHaveLength(1);
    expect(profile?.discography.albums[0]).toMatchObject({
      id: 'a1',
      status: 'partial',
      requestId: 'r1',
      requestStatus: 'pending',
      haveTracks: 3,
      totalTracks: 14,
    });
    expect(profile?.discography.libraryOnly).toEqual([
      { title: 'Rare B-sides', year: 2009, status: 'available', haveTracks: null, totalTracks: null },
    ]);
    MusicArtistProfileSchema.parse(profile);
  });

  it('flags Wikimedia-hosted artist photos for attribution', () => {
    expect(artistImageCredit('https://upload.wikimedia.org/wikipedia/commons/a/a1/x.jpg')).toBe('Photo: Wikimedia Commons');
    expect(artistImageCredit('https://commons.wikimedia.org/wiki/Special:FilePath/x.jpg')).toBe('Photo: Wikimedia Commons');
    expect(artistImageCredit('https://evil.example/upload.wikimedia.org/x.jpg')).toBeNull();
    expect(artistImageCredit('/api/covers/x.jpg')).toBeNull();
    expect(artistImageCredit(null)).toBeNull();
    const profile = normalizeArtistProfile({
      artist: { name: 'A', image_url: 'https://upload.wikimedia.org/x.jpg' },
    });
    expect(profile?.artist.imageCredit).toBe('Photo: Wikimedia Commons');
    expect(profile?.artist.imageUrl).toBe('https://upload.wikimedia.org/x.jpg');
  });

  it('returns null when there is no artist name', () => {
    expect(normalizeArtistProfile({ artist: {} })).toBeNull();
    expect(normalizeArtistProfile(null)).toBeNull();
  });
});

describe('getArtistProfile for an unlinked user', () => {
  it('returns null and never calls TrackSeerr', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-key',
    });
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const client = createTrackseerrClient({ config, fetchImpl });
    const user = {
      id: 9,
      plexUserId: null,
      authProvider: 'fake-idp',
      subject: null,
      username: 'oidc-user',
      email: null,
      thumb: null,
      role: 'user' as const,
    };
    expect(await client.getArtistProfile(user, { discoveryId: '27' })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('GET /api/requests/music/artist-profile', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) await app.close();
    if (db) db.close();
    app = undefined;
    db = undefined;
  });

  async function setup(
    fetchImpl: typeof fetch,
    plexUserId = '55501',
  ): Promise<{ server: FastifyInstance; cookie: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: '',
      SEERR_API_KEY: '',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId,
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
    return { server: app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('returns the whitelisted profile and forwards discovery_id upstream', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () => new Response(JSON.stringify(UPSTREAM_PROFILE), { status: 200, headers: JSON_HEADERS }),
    );
    const { server, cookie } = await setup(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/artist-profile?discoveryId=27',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('preview');
    expect(res.body).not.toContain('lib-9');
    expect(MusicArtistProfileSchema.parse(res.json()).topTracks).toHaveLength(1);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/api/discovery/artist-profile');
    expect(url.searchParams.get('discovery_id')).toBe('27');
  });

  it('forwards library_artist_id for a library target', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () => new Response(JSON.stringify(UPSTREAM_PROFILE), { status: 200, headers: JSON_HEADERS }),
    );
    const { server, cookie } = await setup(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/artist-profile?libraryArtistId=lib-9',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('library_artist_id')).toBe('lib-9');
  });

  it.each([
    ['neither id', '/api/requests/music/artist-profile'],
    ['both ids', '/api/requests/music/artist-profile?discoveryId=1&libraryArtistId=2'],
    ['blank id', '/api/requests/music/artist-profile?discoveryId=%20'],
  ])('400 for %s without calling upstream', async (_label, url) => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, cookie } = await setup(fetchMock);
    const res = await server.inject({ method: 'GET', url, headers: { cookie } });
    expect(res.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['..%2Fetc', 'a%2Fb', 'a%5Cb', 'x'.repeat(201)])('404 for invalid id %s without calling upstream', async (id) => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, cookie } = await setup(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: `/api/requests/music/artist-profile?discoveryId=${id}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('404 when upstream has no such artist', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () => new Response('{}', { status: 404, headers: JSON_HEADERS }),
    );
    const { server, cookie } = await setup(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/artist-profile?discoveryId=27',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('502 on upstream failure without leaking the upstream body', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () => new Response('secret upstream stack trace', { status: 500 }),
    );
    const { server, cookie } = await setup(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/artist-profile?discoveryId=27',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain('secret upstream');
  });

  it('401 without a session', async () => {
    const { server } = await setup(vi.fn<typeof fetch>());
    const res = await server.inject({ method: 'GET', url: '/api/requests/music/artist-profile?discoveryId=1' });
    expect(res.statusCode).toBe(401);
  });
});
