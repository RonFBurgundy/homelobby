import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { PeopleSearchResponseSchema, PersonPageSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, type MediaRequestProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const jsonHeaders = { 'content-type': 'application/json' };

describe('people-seerr', () => {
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
    seerrFetch: typeof fetch,
    seerrOverride?: MediaRequestProvider,
  ): Promise<{ app: FastifyInstance; cookie: string }> {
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
      seerr: seerrOverride ?? createSeerrClient({ config, fetchImpl: seerrFetch }),
      logger: false,
      startBackgroundWorkers: false,
    });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('GET /api/people/search?q=brad pitt returns the Seerr person hit with knownFor', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/search')) {
        return new Response(
          JSON.stringify({
            page: 1,
            totalPages: 1,
            results: [
              {
                id: 550,
                mediaType: 'movie',
                title: 'Fight Club',
                posterPath: '/fc.jpg',
              },
              {
                id: 287,
                mediaType: 'person',
                name: 'Brad Pitt',
                profilePath: '/brad.jpg',
                knownForDepartment: 'Acting',
                knownFor: [
                  { id: 550, mediaType: 'movie', title: 'Fight Club' },
                  { id: 807, mediaType: 'movie', title: 'Se7en' },
                  { id: 16869, mediaType: 'movie', title: 'Inglourious Basterds' },
                  { id: 161, mediaType: 'movie', title: "Ocean's Eleven" },
                ],
              },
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
      url: '/api/people/search?q=brad%20pitt',
      headers: { cookie: ctx.cookie },
    });

    expect(res.statusCode).toBe(200);
    const body = PeopleSearchResponseSchema.parse(res.json());
    expect(body.sources).toEqual([{ id: 'seerr', ok: true }]);
    expect(body.people).toHaveLength(1);
    expect(body.people[0]).toEqual({
      sourceId: 'seerr',
      id: '287',
      name: 'Brad Pitt',
      imageUrl: 'https://image.tmdb.org/t/p/w185/brad.jpg',
      roles: ['actor'],
      knownFor: 'Fight Club, Se7en, Inglourious Basterds',
      openRef: null,
    });
  });

  it('GET /api/people/seerr/287 returns rows in order In your library, Request, Directed, Written with correct availability mapping', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/person/287/combined_credits')) {
        return new Response(
          JSON.stringify({
            cast: [
              {
                id: 550,
                mediaType: 'movie',
                title: 'Fight Club',
                character: 'Tyler Durden',
                posterPath: '/fc.jpg',
                releaseDate: '1999-10-15',
                popularity: 90,
                mediaInfo: { status: 5 },
              },
              {
                id: 900,
                mediaType: 'tv',
                name: 'Partial Show',
                character: 'Guest',
                posterPath: '/ps.jpg',
                firstAirDate: '2021-03-01',
                popularity: 50,
                mediaInfo: { status: 4 },
              },
              {
                id: 101,
                mediaType: 'movie',
                title: 'Old Requestable',
                character: 'Hero',
                posterPath: '/old.jpg',
                releaseDate: '1995-09-22',
                popularity: 80,
                mediaInfo: { status: 1 },
              },
              {
                id: 102,
                mediaType: 'movie',
                title: 'New Pending',
                character: 'Lead',
                posterPath: '/new.jpg',
                releaseDate: '2024-06-01',
                popularity: 40,
                mediaInfo: { status: 2 },
              },
              {
                id: 103,
                mediaType: 'movie',
                title: 'Mid Processing',
                posterPath: '/mid.jpg',
                releaseDate: '2018-01-10',
                popularity: 60,
                mediaInfo: { status: 3 },
              },
            ],
            crew: [
              {
                id: 201,
                mediaType: 'movie',
                title: 'Directed Unowned New',
                job: 'Director',
                posterPath: '/d1.jpg',
                releaseDate: '2023-05-01',
                popularity: 70,
              },
              {
                id: 202,
                mediaType: 'movie',
                title: 'Directed Owned Old',
                job: 'Director',
                posterPath: '/d2.jpg',
                releaseDate: '2010-05-01',
                popularity: 30,
                mediaInfo: { status: 5 },
              },
              {
                id: 301,
                mediaType: 'movie',
                title: 'Written Unowned',
                job: 'Writer',
                posterPath: '/w1.jpg',
                releaseDate: '2022-04-01',
                popularity: 50,
              },
              {
                id: 302,
                mediaType: 'tv',
                name: 'Written Owned Series',
                job: 'Creator',
                posterPath: '/w2.jpg',
                firstAirDate: '2015-08-12',
                popularity: 20,
                mediaInfo: { status: 4 },
              },
            ],
          }),
          { status: 200, headers: jsonHeaders },
        );
      }
      if (url.includes('/api/v1/person/287')) {
        return new Response(
          JSON.stringify({
            id: 287,
            name: 'Brad Pitt',
            biography: 'American actor and film producer.',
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
      url: '/api/people/seerr/287',
      headers: { cookie: ctx.cookie },
    });

    expect(res.statusCode).toBe(200);
    const page = PersonPageSchema.parse(res.json());
    expect(page.sourceId).toBe('seerr');
    expect(page.id).toBe('287');
    expect(page.name).toBe('Brad Pitt');
    expect(page.imageUrl).toBe('https://image.tmdb.org/t/p/w185/brad.jpg');
    expect(page.bio).toBe('American actor and film producer.');
    expect(page.facts).toEqual([
      { label: 'Born', value: '1963-12-18, Shawnee, Oklahoma' },
      { label: 'Known for', value: 'Acting' },
    ]);
    expect(page.links).toEqual([
      { label: 'TMDB', url: 'https://www.themoviedb.org/person/287' },
    ]);

    expect(page.rows.map((r) => ({ key: r.key, title: r.title }))).toEqual([
      { key: 'in-library', title: 'In your library' },
      { key: 'request', title: 'Request' },
      { key: 'directed', title: 'Directed' },
      { key: 'written', title: 'Written' },
    ]);

    // In your library: available + partial
    expect(
      page.rows[0]?.credits.map((c) => ({
        ref: c.ref,
        title: c.title,
        subtitle: c.subtitle,
        availability: c.availability,
        year: c.year,
      })),
    ).toEqual([
      {
        ref: { provider: 'seerr', kind: 'movie', id: '550' },
        title: 'Fight Club',
        subtitle: 'Tyler Durden',
        availability: 'available',
        year: 1999,
      },
      {
        ref: { provider: 'seerr', kind: 'tv', id: '900' },
        title: 'Partial Show',
        subtitle: 'Guest',
        availability: 'partial',
        year: 2021,
      },
    ]);

    // Request: newest first, pending/processing -> requested, unknown -> requestable
    expect(
      page.rows[1]?.credits.map((c) => ({
        title: c.title,
        year: c.year,
        availability: c.availability,
        subtitle: c.subtitle,
      })),
    ).toEqual([
      { title: 'New Pending', year: 2024, availability: 'requested', subtitle: 'Lead' },
      { title: 'Mid Processing', year: 2018, availability: 'requested', subtitle: null },
      { title: 'Old Requestable', year: 1995, availability: 'requestable', subtitle: 'Hero' },
    ]);

    // Directed: library first, then newest
    expect(page.rows[2]?.credits.map((c) => ({ title: c.title, availability: c.availability }))).toEqual([
      { title: 'Directed Owned Old', availability: 'available' },
      { title: 'Directed Unowned New', availability: 'requestable' },
    ]);

    // Written: library first, then newest
    expect(page.rows[3]?.credits.map((c) => ({ title: c.title, availability: c.availability }))).toEqual([
      { title: 'Written Owned Series', availability: 'partial' },
      { title: 'Written Unowned', availability: 'requestable' },
    ]);

    // Reuses the same upstream cache when /api/requests/media/person/287 is called next
    const callsBefore = seerrFetch.mock.calls.length;
    const legacyRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/person/287',
      headers: { cookie: ctx.cookie },
    });
    expect(legacyRes.statusCode).toBe(200);
    expect(seerrFetch.mock.calls.length).toBe(callsBefore);
  });

  it('crew dedupes and maps Screenplay to Written', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/person/525/combined_credits')) {
        return new Response(
          JSON.stringify({
            cast: [],
            crew: [
              {
                id: 27205,
                mediaType: 'movie',
                title: 'Inception',
                job: 'Screenplay',
                releaseDate: '2010-07-16',
                popularity: 100,
              },
              {
                id: 27205,
                mediaType: 'movie',
                title: 'Inception',
                job: 'Writer',
                releaseDate: '2010-07-16',
                popularity: 100,
              },
              {
                id: 27205,
                mediaType: 'movie',
                title: 'Inception',
                job: 'Director',
                releaseDate: '2010-07-16',
                popularity: 100,
              },
              {
                id: 27205,
                mediaType: 'movie',
                title: 'Inception',
                job: 'Producer',
                releaseDate: '2010-07-16',
                popularity: 100,
              },
            ],
          }),
          { status: 200, headers: jsonHeaders },
        );
      }
      if (url.includes('/api/v1/person/525')) {
        return new Response(
          JSON.stringify({
            id: 525,
            name: 'Christopher Nolan',
            biography: '',
            knownForDepartment: 'Directing',
          }),
          { status: 200, headers: jsonHeaders },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const ctx = await setupApp(seerrFetch);
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/people/seerr/525',
      headers: { cookie: ctx.cookie },
    });

    expect(res.statusCode).toBe(200);
    const page = PersonPageSchema.parse(res.json());
    expect(page.bio).toBeNull();
    expect(page.rows.map((r) => r.key)).toEqual(['directed', 'written']);
    expect(page.rows[0]?.credits).toHaveLength(1);
    expect(page.rows[0]?.credits[0]?.title).toBe('Inception');
    expect(page.rows[1]?.credits).toHaveLength(1);
    expect(page.rows[1]?.credits[0]?.title).toBe('Inception');
    expect(page.rows[1]?.credits[0]?.subtitle).toBe('Screenplay');
  });

  it('empty rows are omitted', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/person/777/combined_credits')) {
        return new Response(
          JSON.stringify({
            cast: [
              {
                id: 42,
                mediaType: 'movie',
                title: 'Only Requestable',
                releaseDate: '2020-01-01',
                popularity: 10,
              },
            ],
            crew: [],
          }),
          { status: 200, headers: jsonHeaders },
        );
      }
      if (url.includes('/api/v1/person/777')) {
        return new Response(
          JSON.stringify({
            id: 777,
            name: 'New Actor',
            biography: 'Bio',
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
      url: '/api/people/seerr/777',
      headers: { cookie: ctx.cookie },
    });

    expect(res.statusCode).toBe(200);
    const page = PersonPageSchema.parse(res.json());
    expect(page.rows.map((r) => r.key)).toEqual(['request']);
  });

  it('unknown person is 404', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response('Not found', { status: 404 });
    });

    const ctx = await setupApp(seerrFetch);
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/people/seerr/999999',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(404);

    const nonNumeric = await ctx.app.inject({
      method: 'GET',
      url: '/api/people/seerr/not-a-number',
      headers: { cookie: ctx.cookie },
    });
    expect(nonNumeric.statusCode).toBe(404);
  });

  it('a backend without searchPeople registers no person source', async () => {
    const unused = async (): Promise<never> => {
      throw new Error('not used');
    };
    const minimalBackend: MediaRequestProvider = {
      isConfigured: true,
      discover: unused,
      discoverHome: unused,
      getMediaDetail: async () => null,
      listRecommendations: async () => [],
      getPersonDetail: async () => null,
      getCollection: async () => null,
      createRequest: unused,
      listRequests: unused,
      listRequestsForWatch: async () => [],
      deleteRequest: async () => ({ ok: true }),
      updateRequestSeasons: unused,
      listGenres: unused,
      listNetworks: async () => [],
      discoverNetwork: unused,
      listStudios: async () => [],
      discoverStudio: unused,
      discoverByGenre: unused,
      listMyIssues: unused,
      listWatchlistEntries: async () => [],
      createIssue: unused,
      getIssueThread: unused,
      addIssueComment: unused,
      setIssueStatus: unused,
      getUserQuotaAndNotifications: unused,
      updateUserNotifications: unused,
      getDiscoverPrefs: async () => null,
      updateDiscoverPrefs: async () => null,
    };

    const ctx = await setupApp(vi.fn<typeof fetch>(), minimalBackend);
    const searchRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/people/search?q=brad%20pitt',
      headers: { cookie: ctx.cookie },
    });
    expect(searchRes.statusCode).toBe(200);
    const body = PeopleSearchResponseSchema.parse(searchRes.json());
    expect(body.sources).toEqual([]);
    expect(body.people).toEqual([]);

    const pageRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/people/seerr/287',
      headers: { cookie: ctx.cookie },
    });
    expect(pageRes.statusCode).toBe(404);
  });
});
