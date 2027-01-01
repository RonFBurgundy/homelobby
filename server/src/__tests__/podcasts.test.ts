import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  FEATURE_IDS,
  PodcastDetailResponseSchema,
  PodcastsResponseSchema,
  RecentPodcastEpisodesResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, subjectFor, upsertUser } from '../db/index.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import { createAudiobookshelfClient } from '../providers/index.js';
import { stripHtml } from '../providers/audiobookshelfPodcasts.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { PodcastSource } from '../services/podcasts/index.js';

const API_KEY = 'super-secret-abs-token';
const BASE = 'http://192.168.1.11:13378';

function makeConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    AUDIOBOOKSHELF_URL: BASE,
    AUDIOBOOKSHELF_API_KEY: API_KEY,
  });
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const LIBRARIES = {
  libraries: [
    { id: 'lib_books', mediaType: 'book', path: '/srv/secret/audiobooks' },
    { id: 'lib_pods', mediaType: 'podcast', path: '/srv/secret/podcasts' },
  ],
};

const POD_ITEM = {
  id: 'li_pod1',
  mediaType: 'podcast',
  path: '/srv/secret/podcasts/Show',
  libraryFiles: [{ ino: '999', metadata: { path: '/srv/secret/x.mp3' } }],
  media: {
    numEpisodes: 3,
    metadata: {
      title: 'The Show',
      author: 'Host Name',
      description: '<p>Weekly <b>chat</b> &amp; more<script>alert(1)</script></p>',
      feedUrl: 'https://feeds.example/private-token',
    },
    episodes: [
      {
        id: 'ep_old',
        title: 'Old one',
        description: '<p>Old</p>',
        publishedAt: Date.UTC(2024, 0, 1),
        audioFile: { ino: '111', duration: 600, metadata: { filename: 'old.mp3', size: 1000, path: '/secret/old.mp3' } },
      },
      {
        id: 'ep_new',
        title: 'New one',
        description: 'Line one<br>Line two &lt;3',
        pubDate: 'Tue, 05 Mar 2024 10:00:00 GMT',
        duration: 1234.5,
        size: 5000,
        season: '2',
        episode: '7',
        audioFile: { ino: '222', metadata: { filename: 'new.mp3', size: 5000 } },
      },
      {
        id: 'ep_nofile',
        title: 'No file',
        publishedAt: Date.UTC(2023, 0, 1),
      },
    ],
  },
};

interface AbsHarness {
  readonly fetchImpl: typeof fetch;
  readonly calls: string[];
  readonly signals: Array<AbortSignal | undefined>;
}

function absFetch(opts: { readonly podcastLibrary?: boolean } = {}): AbsHarness {
  const calls: string[] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const hasPods = opts.podcastLibrary ?? true;
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push(url);
    signals.push(init?.signal ?? undefined);
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${API_KEY}`);
    const path = url.slice(BASE.length);
    if (path === '/api/libraries') {
      return json(hasPods ? LIBRARIES : { libraries: [LIBRARIES.libraries[0]] });
    }
    if (path.startsWith('/api/libraries/lib_pods/items')) {
      return json({ results: [POD_ITEM], total: 1 });
    }
    if (path.startsWith('/api/libraries/lib_pods/search')) {
      return json({ podcast: [{ libraryItem: POD_ITEM }], book: [] });
    }
    if (path === '/api/items/li_pod1?expanded=1') return json(POD_ITEM);
    if (path === '/api/items/li_book?expanded=1') {
      return json({ id: 'li_book', mediaType: 'book', media: { metadata: { title: 'B' } } });
    }
    if (path === '/api/items/li_pod1/cover') {
      return new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (path === '/api/items/li_pod1/file/222/download') {
      return new Response('episode-audio-bytes', {
        status: 200,
        headers: { 'content-type': 'audio/mpeg', 'content-disposition': 'attachment; filename="new.mp3"' },
      });
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls, signals };
}

describe('stripHtml', () => {
  it('removes tags and scripts, keeps line breaks and decodes entities once', () => {
    expect(stripHtml('<p>Hi <b>there</b></p><script>x()</script><p>a &amp; b &lt;b&gt;</p>')).toBe(
      'Hi there\na & b <b>',
    );
    expect(stripHtml('one<br/>two')).toBe('one\ntwo');
    expect(stripHtml('   ')).toBeNull();
    expect(stripHtml(42)).toBeNull();
  });
});

describe('Audiobookshelf podcast client', () => {
  it('lists only podcast libraries, whitelists fields and searches via the library search endpoint', async () => {
    const abs = absFetch();
    const client = createAudiobookshelfClient({ config: makeConfig(), fetchImpl: abs.fetchImpl });
    const page = await client.listPodcasts!({ page: 0, limit: 24 });
    expect(page.items).toEqual([
      { id: 'li_pod1', title: 'The Show', author: 'Host Name', description: 'Weekly chat & more', episodeCount: 3 },
    ]);
    expect(abs.calls.some((u) => u.includes('lib_books/items'))).toBe(false);
    expect(abs.calls.some((u) => u.includes('lib_pods/items') && u.includes('page=0'))).toBe(true);

    await client.listPodcasts!({ q: 'show & tell' });
    expect(abs.calls.some((u) => u.includes('lib_pods/search?q=show%20%26%20tell'))).toBe(true);
  });

  it('refuses non-podcast items and tracks the podcast-library probe', async () => {
    const abs = absFetch({ podcastLibrary: false });
    const client = createAudiobookshelfClient({ config: makeConfig(), fetchImpl: abs.fetchImpl });
    expect(client.hasPodcastLibrary!()).toBe(false);
    expect(await client.refreshPodcastLibraries!()).toBe(false);
    expect(await client.fetchPodcast!('li_book')).toBeNull();

    const withPods = createAudiobookshelfClient({ config: makeConfig(), fetchImpl: absFetch().fetchImpl });
    expect(await withPods.refreshPodcastLibraries!()).toBe(true);
    expect(withPods.hasPodcastLibrary!()).toBe(true);
  });

  it('keeps the previous probe answer when the upstream fails', async () => {
    const warn = vi.fn();
    let fail = false;
    const base = absFetch().fetchImpl;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) =>
      fail ? new Response('boom', { status: 500 }) : base(input, init),
    );
    const client = createAudiobookshelfClient({ config: makeConfig(), fetchImpl, logger: { warn } });
    expect(await client.refreshPodcastLibraries!()).toBe(true);
    fail = true;
    expect(await client.refreshPodcastLibraries!()).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('returns episodes newest first, without file ids or paths in the public DTO', async () => {
    const client = createAudiobookshelfClient({ config: makeConfig(), fetchImpl: absFetch().fetchImpl });
    const detail = await client.fetchPodcast!('li_pod1');
    expect(detail?.episodes.map((e) => e.id)).toEqual(['ep_new', 'ep_old', 'ep_nofile']);
    expect(detail?.episodes[0]).toMatchObject({
      description: 'Line one\nLine two <3',
      durationSeconds: 1234.5,
      sizeBytes: 5000,
      season: '2',
      episode: '7',
      publishedAt: '2024-03-05T10:00:00.000Z',
    });
  });
});

describe('podcast routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(opts: {
    readonly abs?: AbsHarness;
    readonly extraSources?: readonly PodcastSource[];
    readonly denied?: readonly string[];
    readonly role?: 'user' | 'admin';
  } = {}) {
    const config = makeConfig();
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-pod-user',
      username: 'listener',
      email: 'l@example.com',
      thumb: null,
      role: opts.role ?? 'user',
    });
    if (opts.denied) replaceUserDeniedFeatures(db, subjectFor('plex', 'plex-pod-user'), opts.denied);
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const abs = opts.abs ?? absFetch();
    const audiobookshelf = createAudiobookshelfClient({ config, fetchImpl: abs.fetchImpl });
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      audiobookshelf,
      ...(opts.extraSources ? { extraPodcastSources: opts.extraSources } : {}),
    });
    // The probe was started during startup; wait for it so availability is deterministic.
    await audiobookshelf.refreshPodcastLibraries?.();
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, abs };
  }

  it('requires authentication on every podcast endpoint', async () => {
    const h = await setup();
    for (const url of [
      '/api/podcasts',
      '/api/podcasts/audiobookshelf/li_pod1',
      '/api/podcasts/audiobookshelf/li_pod1/cover',
      '/api/podcasts/audiobookshelf/li_pod1/episodes/ep_new/download',
    ]) {
      const res = await h.app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
  });

  it('lists podcasts and paged episodes without leaking upstream data', async () => {
    const h = await setup();
    const list = await h.app.inject({ method: 'GET', url: '/api/podcasts', headers: { cookie: h.cookie } });
    expect(list.statusCode).toBe(200);
    const parsed = PodcastsResponseSchema.parse(list.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.items[0]).toEqual({
      sourceId: 'audiobookshelf',
      id: 'li_pod1',
      title: 'The Show',
      author: 'Host Name',
      description: 'Weekly chat & more',
      episodeCount: 3,
      coverUrl: '/api/podcasts/audiobookshelf/li_pod1/cover',
    });

    const detail = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/audiobookshelf/li_pod1?limit=2',
      headers: { cookie: h.cookie },
    });
    const body = PodcastDetailResponseSchema.parse(detail.json());
    expect(body.totalEpisodes).toBe(3);
    expect(body.hasMore).toBe(true);
    expect(body.episodes.map((e) => e.id)).toEqual(['ep_new', 'ep_old']);
    expect(body.episodes[0]?.downloadUrl).toBe(
      '/api/podcasts/audiobookshelf/li_pod1/episodes/ep_new/download?title=New+one',
    );
    const second = PodcastDetailResponseSchema.parse(
      (
        await h.app.inject({
          method: 'GET',
          url: '/api/podcasts/audiobookshelf/li_pod1?offset=2&limit=2',
          headers: { cookie: h.cookie },
        })
      ).json(),
    );
    expect(second.episodes.map((e) => e.id)).toEqual(['ep_nofile']);
    expect(second.hasMore).toBe(false);

    for (const text of [list.body, detail.body]) {
      expect(text).not.toContain(API_KEY);
      expect(text).not.toContain('192.168.1.11');
      expect(text).not.toContain('/srv/secret');
      expect(text).not.toContain('private-token');
      expect(text).not.toContain('"ino"');
    }
  });

  it('returns 404 for unknown sources, invalid ids, missing podcasts and non-podcast items', async () => {
    const h = await setup();
    const get = (url: string) => h.app.inject({ method: 'GET', url, headers: { cookie: h.cookie } });
    expect((await get('/api/podcasts/nope/li_pod1')).statusCode).toBe(404);
    expect((await get('/api/podcasts/audiobookshelf/..%2Fsecret')).statusCode).toBe(404);
    expect((await get('/api/podcasts/audiobookshelf/missing')).statusCode).toBe(404);
    expect((await get('/api/podcasts/audiobookshelf/li_book')).statusCode).toBe(404);
    expect((await get('/api/podcasts/audiobookshelf/li_pod1/episodes/ep_x/download')).statusCode).toBe(404);
    // An episode without an audio file cannot be downloaded.
    expect((await get('/api/podcasts/audiobookshelf/li_pod1/episodes/ep_nofile/download')).statusCode).toBe(404);
  });

  it('proxies the cover through HomeLobby with cache headers and 304 revalidation', async () => {
    const h = await setup();
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/audiobookshelf/li_pod1/cover',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe(
      'private, max-age=86400, stale-while-revalidate=604800',
    );
    const etag = res.headers['etag'];
    expect(etag).toMatch(/^W\/"/);

    const notModified = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/audiobookshelf/li_pod1/cover',
      headers: { cookie: h.cookie, 'if-none-match': String(etag) },
    });
    expect(notModified.statusCode).toBe(304);
    expect(notModified.headers['cache-control']).toBe(
      'private, max-age=86400, stale-while-revalidate=604800',
    );
  });

  it('streams an episode download with attachment headers and the upstream file endpoint', async () => {
    const h = await setup();
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/audiobookshelf/li_pod1/episodes/ep_new/download',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="new.mp3"; filename*=UTF-8''new.mp3`);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toBe('episode-audio-bytes');
    expect(h.abs.calls).toContain(`${BASE}/api/items/li_pod1/file/222/download`);
  });

  it('aborts the upstream request when the caller signal fires', async () => {
    const abs = absFetch();
    const client = createAudiobookshelfClient({ config: makeConfig(), fetchImpl: abs.fetchImpl });
    const controller = new AbortController();
    const payload = await client.fetchPodcastEpisodeDownload!('li_pod1', 'ep_new', { signal: controller.signal });
    const upstreamSignal = abs.signals[abs.signals.length - 1];
    expect(upstreamSignal?.aborted).toBe(false);
    controller.abort(new Error('Client disconnected'));
    expect(upstreamSignal?.aborted).toBe(true);
    await payload?.body?.cancel().catch(() => undefined);
  });

  it('reports not configured when there is no podcast library and blocks item routes', async () => {
    const h = await setup({ abs: absFetch({ podcastLibrary: false }) });
    const list = await h.app.inject({ method: 'GET', url: '/api/podcasts', headers: { cookie: h.cookie } });
    expect(PodcastsResponseSchema.parse(list.json())).toEqual({ configured: false, items: [], hasMore: false });
    const features = await h.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: h.cookie } });
    const podcasts = (features.json() as { features: Array<{ id: string; available: boolean }> }).features.find(
      (f) => f.id === FEATURE_IDS.podcasts,
    );
    expect(podcasts?.available).toBe(false);
    const detail = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/audiobookshelf/li_pod1',
      headers: { cookie: h.cookie },
    });
    expect(detail.statusCode).toBe(404);
  });

  it('advertises the podcasts feature and honours a per-user denial', async () => {
    const ok = await setup();
    const features = await ok.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: ok.cookie } });
    const entry = (features.json() as { features: Array<{ id: string; available: boolean }> }).features.find(
      (f) => f.id === 'podcasts',
    );
    expect(entry?.available).toBe(true);
    await ok.app.close();
    app = undefined;
    db?.close();

    const denied = await setup({ denied: ['podcasts'] });
    const res = await denied.app.inject({ method: 'GET', url: '/api/podcasts', headers: { cookie: denied.cookie } });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'feature_disabled' });
  });

  it('renders a fake second source end to end next to Audiobookshelf', async () => {
    const downloads: string[] = [];
    const fake: PodcastSource = {
      sourceId: 'fakecast',
      isAvailable: () => true,
      async list({ q }) {
        return {
          hasMore: false,
          items: [
            {
              sourceId: 'fakecast',
              id: 'fc1',
              title: q ? `Fake ${q}` : 'Aardvark Radio',
              author: null,
              description: null,
              episodeCount: 1,
              coverUrl: null,
            },
          ],
        };
      },
      async recentEpisodes() {
        return [];
      },
      async get(podcastId) {
        if (podcastId !== 'fc1') return null;
        return {
          podcast: {
            sourceId: 'fakecast',
            id: 'fc1',
            title: 'Aardvark Radio',
            author: null,
            description: null,
            episodeCount: 1,
            coverUrl: null,
          },
          episodes: [
            {
              id: 'e1',
              title: 'Pilot',
              description: null,
              publishedAt: null,
              durationSeconds: null,
              sizeBytes: null,
              season: null,
              episode: null,
              downloadUrl: '/api/podcasts/fakecast/fc1/episodes/e1/download',
            },
          ],
          totalEpisodes: 1,
          hasMore: false,
        };
      },
      async fetchCover() {
        return null;
      },
      async fetchEpisodeDownload(podcastId, episodeId) {
        downloads.push(`${podcastId}/${episodeId}`);
        return {
          response: new Response('fake-bytes', { headers: { 'content-type': 'audio/ogg' } }),
          filename: 'pilot "1".ogg',
          body: null,
        };
      },
    };
    const h = await setup({ extraSources: [fake], abs: absFetch({ podcastLibrary: false }) });
    const list = PodcastsResponseSchema.parse(
      (await h.app.inject({ method: 'GET', url: '/api/podcasts', headers: { cookie: h.cookie } })).json(),
    );
    expect(list.configured).toBe(true);
    expect(list.items.map((p) => p.sourceId)).toEqual(['fakecast']);

    const detail = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/fakecast/fc1',
      headers: { cookie: h.cookie },
    });
    expect(PodcastDetailResponseSchema.parse(detail.json()).episodes[0]?.title).toBe('Pilot');

    const dl = await h.app.inject({
      method: 'GET',
      url: '/api/podcasts/fakecast/fc1/episodes/e1/download',
      headers: { cookie: h.cookie },
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe('fake-bytes');
    expect(dl.headers['content-disposition']).toBe(
      `attachment; filename="pilot _1_.ogg"; filename*=UTF-8''pilot%20%221%22.ogg`,
    );
    expect(downloads).toEqual(['fc1/e1']);
    expect((await h.app.inject({ method: 'GET', url: '/api/podcasts/fakecast/fc1/cover', headers: { cookie: h.cookie } })).statusCode).toBe(404);

    const features = await h.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: h.cookie } });
    const entry = (features.json() as { features: Array<{ id: string; available: boolean }> }).features.find(
      (f) => f.id === 'podcasts',
    );
    expect(entry?.available).toBe(true);
  });
});

describe('recent episode genres', () => {
  const POD_WITH_GENRES = {
    ...POD_ITEM,
    media: { ...POD_ITEM.media, metadata: { ...POD_ITEM.media.metadata, genres: ['Comedy', 'News'] } },
  };
  const episode = (id: string, extra: object) => ({ id, title: id, libraryItemId: 'li_pod1', ...extra });

  function client(episodes: readonly object[]) {
    const calls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const path = String(input).slice(BASE.length);
      calls.push(path);
      if (path === '/api/libraries') return json(LIBRARIES);
      if (path.startsWith('/api/libraries/lib_pods/recent-episodes')) return json({ episodes });
      if (path.startsWith('/api/libraries/lib_pods/items')) return json({ results: [POD_WITH_GENRES] });
      return new Response('not found', { status: 404 });
    });
    return { calls, abs: createAudiobookshelfClient({ config: makeConfig(), fetchImpl }) };
  }

  it('takes the genres from the embedded parent podcast, with no extra calls', async () => {
    const { abs, calls } = client([
      episode('e1', { podcast: { metadata: { title: 'The Show', genres: ['Comedy', ' News ', 'Comedy', 7] } } }),
      episode('e2', { libraryItem: { id: 'li_pod1', media: { metadata: { genres: ['History'] } } } }),
      episode('e3', {}),
    ]);
    const rows = await abs.listRecentPodcastEpisodes!(10);
    expect(rows.map((r) => [r.episode.id, r.genres])).toEqual([
      ['e1', ['Comedy', 'News']],
      ['e2', ['History']],
      ['e3', []],
    ]);
    expect(calls).toHaveLength(2);
  });

  it('joins from the last podcast list when the payload omits them', async () => {
    const { abs, calls } = client([episode('e1', {})]);
    await abs.listPodcasts!();
    calls.length = 0;
    const rows = await abs.listRecentPodcastEpisodes!(10);
    expect(rows[0]?.genres).toEqual(['Comedy', 'News']);
    expect(calls).toEqual(['/api/libraries', '/api/libraries/lib_pods/recent-episodes?limit=10&page=0']);
  });

  it('are served by the recent-episodes route', async () => {
    const { abs } = client([
      episode('e1', { podcast: { metadata: { genres: ['Comedy'] } } }),
    ]);
    const config = makeConfig();
    const db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-genres',
      username: 'listener',
      email: 'g@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false, audiobookshelf: abs });
    await abs.refreshPodcastLibraries?.();
    const res = await app.inject({
      method: 'GET',
      url: '/api/podcasts/recent-episodes',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(RecentPodcastEpisodesResponseSchema.parse(res.json()).items[0]?.genres).toEqual(['Comedy']);
    await app.close();
    db.close();
  });
});
