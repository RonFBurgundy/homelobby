import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  PeopleSearchResponseSchema,
  PersonPageSchema,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createPeopleService,
  createPersonSourceRegistry,
  type PersonSource,
  type PersonSourceHit,
  type PersonSourcePage,
} from '../services/people/index.js';

let app: FastifyInstance | undefined;
let db: Database.Database | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  db?.close();
  db = undefined;
});

function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SESSION_SECRET: 'people-core-test-secret-0123456789abcdef',
  });
}

function makeViewer(id = 1, username = 'alice'): AuthUser {
  return {
    id,
    plexUserId: `plex-${username}`,
    authProvider: 'plex',
    subject: `plex:plex-${username}`,
    username,
    email: `${username}@example.com`,
    thumb: null,
    role: 'user',
  };
}

function makeFakeSource(
  overrides: Partial<PersonSource> & Pick<PersonSource, 'id' | 'label' | 'roles'>,
): PersonSource {
  return {
    isConfigured: () => true,
    search: async () => [],
    getPerson: async () => null,
    ...overrides,
  };
}

function samplePage(id: string, name: string): PersonSourcePage {
  return {
    id,
    name,
    imageUrl: `/api/people/fake/${id}/photo`,
    bio: 'Actor and producer.',
    facts: [{ label: 'Born', value: '1963-12-18' }],
    roles: ['actor'],
    rows: [
      {
        key: 'library',
        title: 'In Library',
        credits: [
          {
            ref: { provider: 'seerr', kind: 'movie', id: '550' },
            title: 'Fight Club',
            subtitle: 'Tyler Durden',
            imageUrl: 'https://image.tmdb.org/t/p/w500/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
            year: 1999,
            mediaType: 'movie',
            availability: 'available',
            role: 'Tyler Durden',
          },
        ],
      },
    ],
    links: [{ label: 'TMDB', url: 'https://www.themoviedb.org/person/287' }],
  };
}

async function setupAuthedApp(extraPersonSources: readonly PersonSource[]) {
  const cfg = testConfig();
  db = openDatabase(':memory:');
  const user = upsertUser(db, {
    plexUserId: 'plex-alice',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const session = createSession(db, { userId: user.id, ttlDays: 7 }, cfg.sessionSecret);
  const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

  app = await buildApp({
    config: cfg,
    db,
    logger: false,
    startBackgroundWorkers: false,
    extraPersonSources,
  });

  return { app, cookie, user };
}

describe('people-core', () => {
  it('search merges two sources, exact match first, stamps sourceId', async () => {
    const sourceA = makeFakeSource({
      id: 'source-a',
      label: 'Source A',
      roles: ['actor'],
      search: async (): Promise<PersonSourceHit[]> => [
        {
          id: 'shared-id',
          name: 'Brad Pitt Jr.',
          imageUrl: null,
          roles: ['actor'],
          knownFor: 'Indie Film',
          openRef: null,
        },
        // Duplicate within the same source should be merged.
        {
          id: 'shared-id',
          name: 'Brad Pitt Jr. Duplicate',
          imageUrl: null,
          roles: ['actor'],
          knownFor: null,
          openRef: null,
        },
      ],
    });

    const sourceB = makeFakeSource({
      id: 'source-b',
      label: 'Source B',
      roles: ['director'],
      search: async (): Promise<PersonSourceHit[]> => [
        // Same id as sourceA, different source -> must NOT be merged.
        {
          id: 'shared-id',
          name: 'Brád Pitt',
          imageUrl: 'https://example.com/brad.jpg',
          roles: ['actor', 'director'],
          knownFor: 'Fight Club',
          openRef: null,
        },
      ],
    });

    const { app: testApp, cookie } = await setupAuthedApp([sourceA, sourceB]);

    const res = await testApp.inject({
      method: 'GET',
      url: '/api/people/search?q=brad+pitt',
      headers: { cookie },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');

    const body = PeopleSearchResponseSchema.parse(res.json());
    expect(body.sources).toEqual([
      { id: 'source-a', ok: true },
      { id: 'source-b', ok: true },
    ]);
    expect(body.people.map((p) => ({ sourceId: p.sourceId, id: p.id, name: p.name }))).toEqual([
      { sourceId: 'source-b', id: 'shared-id', name: 'Brád Pitt' },
      { sourceId: 'source-a', id: 'shared-id', name: 'Brad Pitt Jr.' },
    ]);
  });

  it('a failing/slow source is ok:false and others still return', async () => {
    const failingSource = makeFakeSource({
      id: 'failing',
      label: 'Failing',
      roles: ['actor'],
      search: async () => {
        throw new Error('upstream down');
      },
    });
    const workingSource = makeFakeSource({
      id: 'working',
      label: 'Working',
      roles: ['actor'],
      search: async () => [
        {
          id: '287',
          name: 'Brad Pitt',
          imageUrl: null,
          roles: ['actor'],
          knownFor: 'Se7en',
          openRef: null,
        },
      ],
    });

    const { app: testApp, cookie } = await setupAuthedApp([failingSource, workingSource]);
    const res = await testApp.inject({
      method: 'GET',
      url: '/api/people/search?q=brad',
      headers: { cookie },
    });

    expect(res.statusCode).toBe(200);
    const body = PeopleSearchResponseSchema.parse(res.json());
    expect(body.sources).toEqual([
      { id: 'failing', ok: false },
      { id: 'working', ok: true },
    ]);
    expect(body.people).toHaveLength(1);
    expect(body.people[0]?.sourceId).toBe('working');

    // Also verify timeout + AbortSignal behavior in the service directly.
    let aborted = false;
    const slowSource = makeFakeSource({
      id: 'slow',
      label: 'Slow',
      roles: ['actor'],
      search: (_viewer, _q, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        }),
    });
    const registry = createPersonSourceRegistry([slowSource, workingSource]);
    const warn = vi.fn();
    const service = createPeopleService({
      registry,
      log: { warn },
      timeoutMs: 25,
    });

    const result = await service.search(makeViewer(), 'brad');
    expect(aborted).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'slow' }),
      'Person source failed',
    );
    expect(result.sources).toEqual([
      { id: 'slow', ok: false },
      { id: 'working', ok: true },
    ]);
    expect(result.people).toHaveLength(1);
  });

  it('short query is 400', async () => {
    const { app: testApp, cookie } = await setupAuthedApp([]);

    const oneChar = await testApp.inject({
      method: 'GET',
      url: '/api/people/search?q=a',
      headers: { cookie },
    });
    expect(oneChar.statusCode).toBe(400);

    const spacesOnly = await testApp.inject({
      method: 'GET',
      url: '/api/people/search?q=%20a%20',
      headers: { cookie },
    });
    expect(spacesOnly.statusCode).toBe(400);

    const missing = await testApp.inject({
      method: 'GET',
      url: '/api/people/search',
      headers: { cookie },
    });
    expect(missing.statusCode).toBe(400);
  });

  it('unauthenticated is 401', async () => {
    const { app: testApp } = await setupAuthedApp([]);

    const searchRes = await testApp.inject({
      method: 'GET',
      url: '/api/people/search?q=brad',
    });
    expect(searchRes.statusCode).toBe(401);

    const personRes = await testApp.inject({
      method: 'GET',
      url: '/api/people/fake/287',
    });
    expect(personRes.statusCode).toBe(401);
  });

  it('getPerson returns the page; unknown source or id 404; cached within the TTL', async () => {
    const source = makeFakeSource({
      id: 'tmdb-fake',
      label: 'TMDB Fake',
      roles: ['actor'],
      getPerson: async (_viewer, id) => (id === '287' ? samplePage(id, 'Brad Pitt') : null),
    });

    const { app: testApp, cookie } = await setupAuthedApp([source]);

    const okRes = await testApp.inject({
      method: 'GET',
      url: '/api/people/tmdb-fake/287',
      headers: { cookie },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['cache-control']).toBe('private, no-store');
    const page = PersonPageSchema.parse(okRes.json());
    expect(page.sourceId).toBe('tmdb-fake');
    expect(page.name).toBe('Brad Pitt');

    const unknownId = await testApp.inject({
      method: 'GET',
      url: '/api/people/tmdb-fake/999999',
      headers: { cookie },
    });
    expect(unknownId.statusCode).toBe(404);

    const unknownSource = await testApp.inject({
      method: 'GET',
      url: '/api/people/missing-source/287',
      headers: { cookie },
    });
    expect(unknownSource.statusCode).toBe(404);

    const badSourceId = await testApp.inject({
      method: 'GET',
      url: '/api/people/BAD_SOURCE/287',
      headers: { cookie },
    });
    expect(badSourceId.statusCode).toBe(400);

    // Service-level TTL cache verification.
    let currentTime = 1_000;
    const getPersonSpy = vi.fn(async (_viewer: AuthUser, id: string) =>
      samplePage(id, 'Brad Pitt'),
    );
    const cachedSource = makeFakeSource({
      id: 'cached-src',
      label: 'Cached',
      roles: ['actor'],
      getPerson: getPersonSpy,
    });
    const registry = createPersonSourceRegistry([cachedSource]);
    const service = createPeopleService({
      registry,
      log: { warn: vi.fn() },
      cacheTtlMs: 10_000,
      now: () => currentTime,
    });

    const alice = makeViewer(1, 'alice');
    const bob = makeViewer(2, 'bob');

    await service.getPerson(alice, 'cached-src', '287');
    await service.getPerson(alice, 'cached-src', '287');
    expect(getPersonSpy).toHaveBeenCalledTimes(1);

    // Separate viewer gets its own cache entry.
    await service.getPerson(bob, 'cached-src', '287');
    expect(getPersonSpy).toHaveBeenCalledTimes(2);

    // Advance past TTL -> re-fetches.
    currentTime += 10_001;
    await service.getPerson(alice, 'cached-src', '287');
    expect(getPersonSpy).toHaveBeenCalledTimes(3);
  });

  it('a feature-hidden source is skipped', async () => {
    const hiddenSource = makeFakeSource({
      id: 'hidden-src',
      label: 'Hidden',
      roles: ['actor'],
      featureIds: ['secret_feature'],
      search: async () => [
        {
          id: '1',
          name: 'Brad Pitt',
          imageUrl: null,
          roles: ['actor'],
          knownFor: null,
          openRef: null,
        },
      ],
      getPerson: async (_viewer, id) => samplePage(id, 'Brad Pitt'),
    });
    const visibleSource = makeFakeSource({
      id: 'visible-src',
      label: 'Visible',
      roles: ['author'],
      featureIds: ['public_feature'],
      search: async () => [
        {
          id: '2',
          name: 'Brad Author',
          imageUrl: null,
          roles: ['author'],
          knownFor: null,
          openRef: null,
        },
      ],
    });

    const registry = createPersonSourceRegistry([hiddenSource, visibleSource]);
    const service = createPeopleService({
      registry,
      log: { warn: vi.fn() },
      features: {
        canUse: (ids) => !ids.includes('secret_feature'),
      },
    });

    const alice = makeViewer(1, 'alice');
    const searchRes = await service.search(alice, 'brad');
    expect(searchRes.sources).toEqual([{ id: 'visible-src', ok: true }]);
    expect(searchRes.people).toHaveLength(1);
    expect(searchRes.people[0]?.sourceId).toBe('visible-src');

    const hiddenPage = await service.getPerson(alice, 'hidden-src', '1');
    expect(hiddenPage).toBeNull();
  });

  it('a fake second integration registered as a PersonSource appears end to end', async () => {
    const firstIntegration = makeFakeSource({
      id: 'movies-fake',
      label: 'Movies',
      roles: ['actor'],
      search: async () => [
        {
          id: 'm1',
          name: 'Neil Gaiman',
          imageUrl: null,
          roles: ['writer'],
          knownFor: 'Sandman',
          openRef: null,
        },
      ],
      getPerson: async (_viewer, id) => samplePage(id, 'Neil Gaiman'),
    });

    const secondIntegration = makeFakeSource({
      id: 'books-fake',
      label: 'Books',
      roles: ['author'],
      search: async () => [
        {
          id: 'b1',
          name: 'Neil Gaiman',
          imageUrl: '/api/books/author/b1/photo',
          roles: ['author'],
          knownFor: 'American Gods',
          openRef: null,
        },
      ],
      getPerson: async (_viewer, id): Promise<PersonSourcePage> => ({
        id,
        name: 'Neil Gaiman',
        imageUrl: '/api/books/author/b1/photo',
        bio: 'English author of short fiction and novels.',
        facts: [],
        roles: ['author'],
        rows: [
          {
            key: 'books',
            title: 'Books',
            credits: [
              {
                ref: { provider: 'calibre-web', kind: 'book', id: '42' },
                title: 'American Gods',
                subtitle: null,
                imageUrl: '/api/books/42/cover',
                year: 2001,
                mediaType: 'book',
                availability: 'available',
                role: 'Author',
              },
            ],
          },
        ],
        links: [{ label: 'Hardcover', url: 'https://hardcover.app/authors/neil-gaiman' }],
      }),
    });

    const { app: testApp, cookie } = await setupAuthedApp([firstIntegration, secondIntegration]);

    const searchRes = await testApp.inject({
      method: 'GET',
      url: '/api/people/search?q=neil+gaiman',
      headers: { cookie },
    });
    expect(searchRes.statusCode).toBe(200);
    const searchBody = PeopleSearchResponseSchema.parse(searchRes.json());
    expect(searchBody.sources).toEqual([
      { id: 'movies-fake', ok: true },
      { id: 'books-fake', ok: true },
    ]);
    expect(searchBody.people.map((p) => p.sourceId)).toEqual(['movies-fake', 'books-fake']);

    const pageRes = await testApp.inject({
      method: 'GET',
      url: '/api/people/books-fake/b1',
      headers: { cookie },
    });
    expect(pageRes.statusCode).toBe(200);
    const pageBody = PersonPageSchema.parse(pageRes.json());
    expect(pageBody.sourceId).toBe('books-fake');
    expect(pageBody.rows[0]?.credits[0]?.title).toBe('American Gods');
  });
});
