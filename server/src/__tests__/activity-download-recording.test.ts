import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { ActivityFeedResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createAudiobookLibrarySourceRegistry,
  type AudiobookLibrarySource,
} from '../services/bookLibrary/index.js';
import type { ComicSource } from '../services/comics/index.js';
import type { PodcastSource } from '../services/podcasts/index.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
} from '../integrations/index.js';

function createFakeAudiobookSource(missingIds: ReadonlySet<string> = new Set()): AudiobookLibrarySource {
  return {
    sourceId: 'audiobookshelf',
    label: 'Audiobookshelf',
    isAvailable: () => true,
    listAudiobooks: async () => ({ configured: true, total: 0, items: [] }),
    fetchCover: async () => null,
    fetchDownloadStream: async (itemId) => {
      if (missingIds.has(itemId)) return null;
      return {
        response: new Response('fake-audio-bytes', {
          headers: { 'content-type': 'audio/mpeg' },
        }),
        body: null,
        filename: 'Dune.m4b',
      };
    },
  };
}

function createFakeComicSource(missingIds: ReadonlySet<string> = new Set()): ComicSource {
  return {
    sourceId: 'fakecomics',
    isAvailable: () => true,
    listLibraries: async () => [],
    list: async () => ({ items: [], hasMore: false }),
    recent: async () => [],
    get: async () => null,
    fetchSeriesCover: async () => null,
    fetchBookCover: async () => null,
    fetchBookDownload: async (_seriesId, bookId) => {
      if (missingIds.has(bookId)) return null;
      return {
        response: new Response('fake-comic-bytes', {
          headers: { 'content-type': 'application/zip' },
        }),
        body: null,
        filename: 'Saga #1.cbz',
      };
    },
  };
}

function createFakePodcastSource(missingIds: ReadonlySet<string> = new Set()): PodcastSource {
  return {
    sourceId: 'fakecast',
    isAvailable: () => true,
    list: async () => ({ items: [], hasMore: false }),
    recentEpisodes: async () => [],
    get: async () => null,
    fetchCover: async () => null,
    fetchEpisodeDownload: async (_podcastId, episodeId) => {
      if (missingIds.has(episodeId)) return null;
      return {
        response: new Response('fake-podcast-bytes', {
          headers: { 'content-type': 'audio/mpeg' },
        }),
        body: null,
        filename: 'Episode 42.mp3',
      };
    },
  };
}

function comicIntegrationDescriptor(source: ComicSource): IntegrationDescriptor {
  return {
    slug: 'fakecomics',
    name: 'Fake Comics',
    description: 'Fake Komga integration',
    categories: ['books'],
    icon: 'book',
    envKeys: [],
    capabilities: [],
    register: { comicSources: (registry) => registry.register(source) },
    features: [
      {
        id: 'comics',
        routePrefixes: ['/api/comics'],
        isConfigured: () => true,
      },
    ],
    create: () => ({}),
  };
}

interface ActivityEventDbRow {
  readonly id: number;
  readonly user_id: number;
  readonly kind: string;
  readonly service_slug: string;
  readonly media_type: string;
  readonly item_id: string;
  readonly title: string;
  readonly subtitle: string | null;
}

describe('activity download recording', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(opts: { readonly missingIds?: ReadonlySet<string> } = {}) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SESSION_SECRET: 'activity-download-recording-secret-0123456789',
    });
    const database = openDatabase(':memory:');
    db = database;

    const user = upsertUser(database, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);

    const comicSource = createFakeComicSource(opts.missingIds);
    const podcastSource = createFakePodcastSource(opts.missingIds);
    const audiobookSource = createFakeAudiobookSource(opts.missingIds);

    const integrations = createIntegrationRegistry([
      ...createDefaultIntegrationRegistry().list(),
      comicIntegrationDescriptor(comicSource),
    ]);

    app = await buildApp({
      config,
      db: database,
      logger: false,
      startBackgroundWorkers: false,
      audiobookLibrarySources: createAudiobookLibrarySourceRegistry([audiobookSource]),
      extraPodcastSources: [podcastSource],
      integrations,
    });

    return {
      app,
      db: database,
      user,
      cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    };
  }

  function listEvents(database: Database.Database): ActivityEventDbRow[] {
    return database
      .prepare<[], ActivityEventDbRow>(
        'SELECT id, user_id, kind, service_slug, media_type, item_id, title, subtitle FROM user_activity_events ORDER BY id ASC',
      )
      .all();
  }

  it('audiobook download records one event with the title from the query and the source slug', async () => {
    const h = await setup();

    const res = await h.app.inject({
      method: 'GET',
      url: '/api/audiobooks/ab_101/download?title=Dune%20Messiah&authors=Frank%20Herbert',
      headers: { cookie: h.cookie },
    });

    expect(res.statusCode).toBe(200);
    const events = listEvents(h.db);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      user_id: h.user.id,
      kind: 'downloaded',
      service_slug: 'audiobookshelf',
      media_type: 'audiobook',
      item_id: 'ab_101',
      title: 'Dune Messiah',
      subtitle: 'Frank Herbert',
    });
  });

  it('a repeated download within 10 minutes records once', async () => {
    const h = await setup();

    const first = await h.app.inject({
      method: 'GET',
      url: '/api/audiobooks/ab_101/download?title=Dune',
      headers: { cookie: h.cookie },
    });
    const second = await h.app.inject({
      method: 'GET',
      url: '/api/audiobooks/ab_101/download?title=Dune',
      headers: { cookie: h.cookie },
    });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(listEvents(h.db)).toHaveLength(1);
  });

  it('comic and podcast downloads record events with their media types', async () => {
    const h = await setup();

    const comicRes = await h.app.inject({
      method: 'GET',
      url: '/api/comics/fakecomics/S1/books/B1/download?title=Saga%20Vol.%201',
      headers: { cookie: h.cookie },
    });
    expect(comicRes.statusCode).toBe(200);

    const podcastRes = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/fakecast/pod1/episodes/ep42/download?title=Episode%2042',
      headers: { cookie: h.cookie },
    });
    expect(podcastRes.statusCode).toBe(200);

    const events = listEvents(h.db);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      user_id: h.user.id,
      kind: 'downloaded',
      service_slug: 'fakecomics',
      media_type: 'comic',
      item_id: 'B1',
      title: 'Saga Vol. 1',
      subtitle: null,
    });
    expect(events[1]).toMatchObject({
      user_id: h.user.id,
      kind: 'downloaded',
      service_slug: 'fakecast',
      media_type: 'podcast',
      item_id: 'ep42',
      title: 'Episode 42',
      subtitle: null,
    });
  });

  it('a failed upstream download (404) records nothing', async () => {
    const h = await setup({ missingIds: new Set(['missing-ab', 'missing-book', 'missing-ep']) });

    const abRes = await h.app.inject({
      method: 'GET',
      url: '/api/audiobooks/missing-ab/download?title=Ghost',
      headers: { cookie: h.cookie },
    });
    const comicRes = await h.app.inject({
      method: 'GET',
      url: '/api/comics/fakecomics/S1/books/missing-book/download?title=Ghost',
      headers: { cookie: h.cookie },
    });
    const podRes = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/fakecast/pod1/episodes/missing-ep/download?title=Ghost',
      headers: { cookie: h.cookie },
    });

    expect(abRes.statusCode).toBe(404);
    expect(comicRes.statusCode).toBe(404);
    expect(podRes.statusCode).toBe(404);
    expect(listEvents(h.db)).toHaveLength(0);
  });

  it('the recorded download appears in GET /api/activity/me', async () => {
    const h = await setup();

    const dlRes = await h.app.inject({
      method: 'GET',
      url: '/api/comics/fakecomics/S1/books/B9/download?title=Watchmen%20%231',
      headers: { cookie: h.cookie },
    });
    expect(dlRes.statusCode).toBe(200);

    const feedRes = await h.app.inject({
      method: 'GET',
      url: '/api/activity/me',
      headers: { cookie: h.cookie },
    });
    expect(feedRes.statusCode).toBe(200);
    const feed = ActivityFeedResponseSchema.parse(feedRes.json());
    expect(feed.items.some((item) => item.kind === 'downloaded' && item.title === 'Watchmen #1')).toBe(true);
  });
});
