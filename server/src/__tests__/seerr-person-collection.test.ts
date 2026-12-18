import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  SeerrCollectionSchema,
  SeerrMediaDetailSchema,
  SeerrPersonDetailSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const jsonHeaders = { 'content-type': 'application/json' };

describe('Seerr person and collection endpoints', () => {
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

  async function setupApp(seerrFetch: typeof fetch): Promise<{ app: FastifyInstance; cookie: string }> {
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
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: seerrFetch }),
      logger: false,
    });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('maps person bio and de-duplicated, capped, ranked credits with posters', async () => {
    const cast = [
      ...Array.from({ length: 50 }, (_, idx) => ({
        id: idx + 1,
        mediaType: 'movie',
        title: `Movie ${idx + 1}`,
        posterPath: `/m${idx + 1}.jpg`,
        releaseDate: '2000-01-01',
        voteAverage: 5,
        popularity: idx,
        character: 'X',
      })),
      // duplicate of movie 1 (different character)
      { id: 1, mediaType: 'movie', title: 'Movie 1', popularity: 0, voteAverage: 5 },
      // same numeric id, different media type is NOT a duplicate
      { id: 1, mediaType: 'tv', name: 'Show 1', popularity: 1000, firstAirDate: '2010-05-05' },
    ];
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/person/287/combined_credits')) {
        return new Response(JSON.stringify({ cast, crew: [] }), { status: 200, headers: jsonHeaders });
      }
      if (url.includes('/api/v1/person/287')) {
        return new Response(
          JSON.stringify({
            id: 287,
            name: 'Brad Pitt',
            biography: 'An actor.',
            birthday: '1963-12-18',
            deathday: null,
            placeOfBirth: 'Shawnee, Oklahoma',
            profilePath: '/brad.jpg',
            knownForDepartment: 'Acting',
          }),
          { status: 200, headers: jsonHeaders },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const ctx = await setupApp(seerrFetch);
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/person/287',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const person = SeerrPersonDetailSchema.parse(res.json());
    expect(person.name).toBe('Brad Pitt');
    expect(person.biography).toBe('An actor.');
    expect(person.placeOfBirth).toBe('Shawnee, Oklahoma');
    expect(person.deathday).toBeNull();
    expect(person.profileUrl).toContain('/brad.jpg');
    expect(person.credits).toHaveLength(40);
    expect(person.credits[0]?.mediaType).toBe('tv');
    expect(person.credits[1]?.title).toBe('Movie 50');
    const keys = person.credits.map((c) => `${c.mediaType}:${c.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(person.credits.every((c) => c.posterUrl === null || c.posterUrl.includes('.jpg'))).toBe(true);
    expect(person.credits.find((c) => c.title === 'Movie 49')?.posterUrl).toContain('/m49.jpg');
  });

  it('sorts collection parts by release date ascending', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/collection/10')) {
        return new Response(
          JSON.stringify({
            id: 10,
            name: 'Star Wars Collection',
            overview: 'Saga',
            posterPath: '/sw.jpg',
            backdropPath: null,
            parts: [
              { id: 3, title: 'Return', releaseDate: '1983-05-25', mediaType: 'movie' },
              { id: 1, title: 'New Hope', releaseDate: '1977-05-25', mediaType: 'movie' },
              { id: 2, title: 'Empire', releaseDate: '1980-05-21' },
            ],
          }),
          { status: 200, headers: jsonHeaders },
        );
      }
      return new Response('Not found', { status: 404 });
    });
    const ctx = await setupApp(seerrFetch);
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/collection/10',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const collection = SeerrCollectionSchema.parse(res.json());
    expect(collection.name).toBe('Star Wars Collection');
    expect(collection.posterUrl).toContain('/sw.jpg');
    expect(collection.parts.map((p) => p.title)).toEqual(['New Hope', 'Empire', 'Return']);
  });

  it('exposes collection on movie detail', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/recommendations')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: jsonHeaders });
      }
      if (url.includes('/api/v1/movie/11')) {
        return new Response(
          JSON.stringify({
            id: 11,
            title: 'A New Hope',
            overview: 'x',
            genres: [],
            collection: { id: 10, name: 'Star Wars Collection', posterPath: '/p.jpg' },
          }),
          { status: 200, headers: jsonHeaders },
        );
      }
      return new Response('Not found', { status: 404 });
    });
    const ctx = await setupApp(seerrFetch);
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/detail/movie/11',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const detail = SeerrMediaDetailSchema.parse(res.json());
    expect(detail.collection).toEqual({ id: 10, name: 'Star Wars Collection' });
  });

  it('rejects invalid ids with 400, upstream 404 with 404, upstream failure with 502, and anonymous with 401', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/person/500') || url.includes('/api/v1/collection/500')) {
        return new Response('boom', { status: 500 });
      }
      return new Response('Not found', { status: 404 });
    });
    const ctx = await setupApp(seerrFetch);
    const headers = { cookie: ctx.cookie };

    for (const url of [
      '/api/requests/media/person/abc',
      '/api/requests/media/person/0',
      '/api/requests/media/collection/-3',
    ]) {
      const res = await ctx.app.inject({ method: 'GET', url, headers });
      expect(res.statusCode).toBe(400);
    }
    expect(seerrFetch).not.toHaveBeenCalled();

    for (const url of ['/api/requests/media/person/999', '/api/requests/media/collection/999']) {
      const res = await ctx.app.inject({ method: 'GET', url, headers });
      expect(res.statusCode).toBe(404);
    }
    for (const url of ['/api/requests/media/person/500', '/api/requests/media/collection/500']) {
      const res = await ctx.app.inject({ method: 'GET', url, headers });
      expect(res.statusCode).toBe(502);
    }
    for (const url of ['/api/requests/media/person/287', '/api/requests/media/collection/10']) {
      const res = await ctx.app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(401);
    }
  });
});
