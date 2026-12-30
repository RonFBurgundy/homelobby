import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { MediaRequestType } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  createOmbiDescriptor,
  type CoreServices,
  type IntegrationDescriptor,
  type IntegrationRegistry,
} from '../integrations/index.js';
import { createMediaBackendRegistry } from '../services/mediaBackends/index.js';
import type { MediaRequestBackend } from '../services/mediaBackends/index.js';
import { listNotifications } from '../services/notifications/index.js';
import type { WatcherRegistry } from '../services/notifications/types.js';
import type { MediaRequestProvider } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const OMBI_URL = 'http://192.168.1.30:3579';
const OMBI_KEY = 'ombi-admin-grade-key-0123';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface FakeMovie {
  id: number;
  tmdb: number;
  title: string;
  owner: string;
  approved: boolean;
  available: boolean;
}

interface OmbiState {
  movies: FakeMovie[];
  createReply: Record<string, unknown> | null;
  readonly calls: Array<{ method: string; path: string; userName: string | null; apiKey: string | null }>;
  fail: boolean;
}

const USERS = [
  { id: 'u-admin', userName: 'ombiadmin', emailAddress: null, userType: 2, providerUserId: '9010', claims: [{ value: 'Admin', enabled: true }] },
  { id: 'u-alice', userName: 'alice', emailAddress: 'a@example.com', userType: 2, providerUserId: '9001', claims: [] },
  { id: 'u-bob', userName: 'bob', emailAddress: null, userType: 2, providerUserId: '9002', claims: [] },
];

function createOmbi(): { fetchImpl: typeof fetch; state: OmbiState } {
  const state: OmbiState = {
    movies: [
      { id: 7, tmdb: 603, title: 'The Matrix', owner: 'alice', approved: false, available: false },
      { id: 8, tmdb: 604, title: 'Reloaded', owner: 'bob', approved: false, available: false },
      { id: 9, tmdb: 605, title: 'Revolutions', owner: 'alice', approved: true, available: false },
    ],
    createReply: null,
    calls: [],
    fail: false,
  };
  const row = (m: FakeMovie) => ({
    id: m.id,
    theMovieDbId: m.tmdb,
    title: m.title,
    posterPath: '/p.jpg',
    releaseDate: '1999-03-31T00:00:00Z',
    requestedDate: `2026-12-23T20:0${m.id % 10}:00Z`,
    approved: m.approved,
    available: m.available,
    denied: null,
    requestedUser: { id: `u-${m.owner}`, userName: m.owner, userAccessToken: 'leak-me-not' },
  });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    state.calls.push({
      method,
      path: url.pathname,
      userName: headers['UserName'] ?? null,
      apiKey: headers['ApiKey'] ?? null,
    });
    if (url.host !== '192.168.1.30:3579') throw new Error(`Unexpected host ${url.host}`);
    if (state.fail) return new Response(`boom ${OMBI_KEY}`, { status: 500 });
    if (url.pathname === '/api/v1/Status/info') return json('4.53.10');
    if (url.pathname === '/api/v1/Identity/Users') return json(USERS);
    if (url.pathname === '/api/v1/Request/movie' && method === 'POST') {
      return json(state.createReply ?? { result: true, isError: false, requestId: 21 });
    }
    if (url.pathname === '/api/v1/Request/movie') return json(state.movies.map(row));
    if (url.pathname === '/api/v1/Request/tv') return json([]);
    if (url.pathname.startsWith('/api/v1/Request/movie/') && method === 'DELETE') {
      const id = Number(url.pathname.split('/').pop());
      state.movies = state.movies.filter((m) => m.id !== id);
      return json({ result: true });
    }
    if (url.pathname.endsWith('/remaining')) {
      return json({ hasLimit: true, limit: 3, remaining: 1, nextRequest: '2026-12-27T00:00:00Z' });
    }
    if (url.pathname.startsWith('/api/v2/Search/Movie/Popular/')) {
      return json([{ id: 603, title: 'The Matrix', releaseDate: '1999-03-31T00:00:00Z', posterPath: '/p.jpg', available: true }]);
    }
    return json({ error: 'not found' }, 404);
  };
  return { fetchImpl, state };
}

function captureDescriptor(sink: { watchers?: WatcherRegistry; core?: CoreServices }): IntegrationDescriptor {
  return {
    slug: 'capture',
    name: 'Capture',
    description: 'test capture',
    categories: ['utilities'],
    icon: 'sparkles',
    envKeys: [],
    capabilities: [],
    register: {
      watchers: (registry, { core }) => {
        sink.watchers = registry;
        sink.core = core;
      },
    },
    create: () => ({}),
  };
}

function registryWith(fetchImpl: typeof fetch, extras: readonly IntegrationDescriptor[]): IntegrationRegistry {
  const bound = createOmbiDescriptor({ fetchImpl });
  return createIntegrationRegistry([
    ...createDefaultIntegrationRegistry().list().map((d) => (d.slug === bound.slug ? bound : d)),
    ...extras,
  ]);
}

describe('Ombi as a movie and TV request backend', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(
    options: {
      readonly env?: Record<string, string>;
      readonly seerr?: MediaRequestProvider;
      readonly extra?: readonly IntegrationDescriptor[];
    } = {},
  ) {
    const sink: { watchers?: WatcherRegistry; core?: CoreServices } = {};
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      OMBI_URL,
      OMBI_API_KEY: OMBI_KEY,
      ...(options.env ?? {}),
    });
    db = openDatabase(':memory:');
    const ombi = createOmbi();
    const mk = (plexUserId: string, username: string, role: 'user' | 'admin' = 'user') => {
      const user = upsertUser(db as Database.Database, { plexUserId, username, email: null, thumb: null, role });
      const session = createSession(db as Database.Database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      return {
        user,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, [CSRF_HEADER_NAME]: session.csrfToken },
      };
    };
    const alice = mk('9001', 'Alice');
    const carol = mk('9003', 'carol');
    const boss = mk('9004', 'boss', 'admin');
    app = await buildApp({
      config,
      db,
      logger: false,
      integrations: registryWith(ombi.fetchImpl, [...(options.extra ?? []), captureDescriptor(sink)]),
      connectionFetch: ombi.fetchImpl,
      ...(options.seerr ? { seerr: options.seerr } : {}),
    });
    return { app, db, ombi, sink, alice, carol, boss };
  }

  const create = (server: FastifyInstance, headers: Record<string, string>, payload: Record<string, unknown>) =>
    server.inject({ method: 'POST', url: '/api/requests/media', headers, payload });

  it('requests as the matching Ombi user, answering with the Ombi-scoped request id', async () => {
    const { app: server, ombi, alice } = await setup();
    const res = await create(server, alice.headers, { mediaType: 'movie', mediaId: 603 });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      ok: true,
      requestId: 42,
      status: 'pending',
      canCancel: false,
      cancelRemovesRecordOnly: false,
    });
    const post = ombi.state.calls.find((c) => c.method === 'POST');
    expect(post).toMatchObject({ path: '/api/v1/Request/movie', userName: 'alice', apiKey: OMBI_KEY });
    expect(res.body).not.toContain(OMBI_KEY);
  });

  it('tells an unlinked user clearly and sends nothing to Ombi', async () => {
    const { app: server, ombi, carol } = await setup();
    const res = await create(server, carol.headers, { mediaType: 'movie', mediaId: 603 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'not_linked',
      error: expect.stringContaining('not linked to Ombi'),
    });
    expect(ombi.state.calls.some((c) => c.method === 'POST')).toBe(false);
    const list = await server.inject({ method: 'GET', url: '/api/requests/media/requests', headers: carol.headers });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ configured: true, requests: [], totalResults: 0 });
  });

  it('never lets a regular user act as an Ombi administrator that shares their name', async () => {
    const { app: server, ombi } = await setup();
    const imposter = upsertUser(db as Database.Database, { plexUserId: '9010', username: 'OmbiAdmin', email: null, thumb: null, role: 'user' });
    const cfg = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const s = createSession(db as Database.Database, { userId: imposter.id, ttlDays: 7 }, cfg.sessionSecret);
    const res = await create(
      server,
      { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, [CSRF_HEADER_NAME]: s.csrfToken },
      { mediaType: 'movie', mediaId: 603 },
    );
    expect(res.statusCode).toBe(403);
    expect(ombi.state.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('enforces Ombi\'s own quota and duplicate refusals with readable answers', async () => {
    const { app: server, ombi, alice } = await setup();
    ombi.state.createReply = {
      result: false,
      isError: true,
      errorCode: 'MovieRequestQuotaExceeded',
      errorMessage: 'You have exceeded your Movie request quota!',
    };
    const quota = await create(server, alice.headers, { mediaType: 'movie', mediaId: 603 });
    expect(quota.statusCode).toBe(429);
    expect(quota.json()).toMatchObject({ code: 'quota_exceeded', error: 'You have exceeded your Movie request quota!' });
    ombi.state.createReply = { result: false, isError: true, errorCode: 'AlreadyRequested', errorMessage: 'Already requested' };
    const dup = await create(server, alice.headers, { mediaType: 'movie', mediaId: 603 });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ code: 'already_requested' });
  });

  it('hides upstream failures behind a generic 502 that carries no key', async () => {
    const { app: server, ombi, alice } = await setup();
    ombi.state.fail = true;
    const res = await create(server, alice.headers, { mediaType: 'movie', mediaId: 603 });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain(OMBI_KEY);
    expect(res.body).not.toContain('192.168.1.30');
  });

  it('lists only the signed-in user\'s requests with Home Lobby statuses', async () => {
    const { app: server, alice } = await setup();
    const res = await server.inject({ method: 'GET', url: '/api/requests/media/requests', headers: alice.headers });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { requests: Array<{ id: number; title: string; status: string; mediaStatus: string }> };
    expect(body.requests.map((r) => [r.title, r.status, r.mediaStatus])).toEqual([
      ['Revolutions', 'approved', 'processing'],
      ['The Matrix', 'pending', 'pending'],
    ]);
    expect(res.body).not.toContain('leak-me-not');
    expect(body.requests.map((r) => r.id)).toEqual([18, 14]);
  });

  it('cancels only the user\'s own pending request; the admin principal does the delete', async () => {
    const { app: server, ombi, alice, boss } = await setup();
    const del = (headers: Record<string, string>, id: number) =>
      server.inject({ method: 'DELETE', url: `/api/requests/media/requests/${id}`, headers });

    expect((await del(alice.headers, 16)).statusCode).toBe(404); // bob's
    expect((await del(alice.headers, 18)).statusCode).toBe(403); // already approved
    expect((await del(alice.headers, 999)).statusCode).toBe(404);
    expect(ombi.state.calls.some((c) => c.method === 'DELETE')).toBe(false);

    expect((await del(alice.headers, 14)).statusCode).toBe(200);
    const removal = ombi.state.calls.find((c) => c.method === 'DELETE');
    expect(removal).toMatchObject({ path: '/api/v1/Request/movie/7', userName: null });

    expect((await del(boss.headers, 16)).statusCode).toBe(200);
  });

  it('browses through Ombi when it is the only backend', async () => {
    const { app: server, alice } = await setup();
    const res = await server.inject({ method: 'GET', url: '/api/requests/media?feed=movies', headers: alice.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ configured: true, feed: 'movies', results: [{ id: 603, status: 'available' }] });
    const features = await server.inject({ method: 'GET', url: '/api/features', headers: alice.headers });
    expect(features.body).toContain('movies_tv');
  });

  it('shows Ombi requests in the recent feed and Ombi limits in the account summary, and links by username', async () => {
    const { app: server, db: database, alice, carol } = await setup();
    const recent = await server.inject({ method: 'GET', url: '/api/requests/recent', headers: alice.headers });
    expect(recent.statusCode).toBe(200);
    const items = (recent.json() as { items?: Array<{ sourceId: string; title: string }> }).items ?? [];
    expect(items.every((i) => i.sourceId === 'ombi')).toBe(true);
    expect(items.map((i) => i.title).sort()).toEqual(['Revolutions', 'The Matrix']);

    const summary = await server.inject({ method: 'GET', url: '/api/account/summary', headers: alice.headers });
    expect(summary.statusCode).toBe(200);
    expect(summary.body).toContain('Movies & TV (Ombi)');
    expect(summary.body).toContain('Movies Quota');
    const identity = database
      .prepare('SELECT external_id FROM external_identities WHERE user_id = ? AND integration = ?')
      .get(alice.user.id, 'ombi');
    expect(identity).toEqual({ external_id: 'u-alice' });

    await server.inject({ method: 'GET', url: '/api/account/summary', headers: carol.headers });
    expect(
      database.prepare('SELECT 1 FROM external_identities WHERE user_id = ? AND integration = ?').get(carol.user.id, 'ombi'),
    ).toBeUndefined();
  });

  it('notifies the requesting user once when Ombi reports the request available', async () => {
    const { app: server, ombi, sink, alice, db: database } = await setup();
    // Sign-in runs the linker, which writes the identity the watcher resolves owners through.
    await server.inject({ method: 'GET', url: '/api/account/summary', headers: alice.headers });
    const watcher = sink.watchers?.list().find((w) => w.id === 'request-status');
    const notify = sink.core?.notifications.notify;
    if (!watcher || !notify) throw new Error('watcher or notify missing');
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    await watcher.run({ notify, logger });
    expect(listNotifications(database, alice.user.id, { limit: 20 }).items).toHaveLength(0);

    const matrix = ombi.state.movies.find((m) => m.id === 7);
    if (!matrix) throw new Error('fixture missing');
    matrix.available = true;
    await watcher.run({ notify, logger });
    await watcher.run({ notify, logger });
    const items = listNotifications(database, alice.user.id, { limit: 20 }).items;
    expect(items.filter((i) => i.source === 'ombi' && i.kind === 'request_available')).toHaveLength(1);
    expect(items[0]?.title).toBe('The Matrix: Available');
  });

  it('keeps the key out of the connection status', async () => {
    const { app: server, boss } = await setup();
    const res = await server.inject({ method: 'GET', url: '/api/admin/connections', headers: boss.headers });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('OMBI_URL');
    expect(res.body).toContain('OMBI_API_KEY');
    expect(res.body).not.toContain(OMBI_KEY);
  });

  describe('with Seerr configured too', () => {
    const seerrDouble = () => {
      const discover = vi.fn(async (params: { feed: 'trending' }) => ({
        configured: true,
        feed: params.feed,
        query: '',
        page: 1,
        totalPages: 1,
        results: [],
      }));
      const provider = { isConfigured: true, discover } as unknown as MediaRequestProvider;
      return { provider, discover };
    };

    it('keeps Seerr as the active backend by default', async () => {
      const { provider, discover } = seerrDouble();
      const { app: server, ombi, alice } = await setup({ seerr: provider });
      const res = await server.inject({ method: 'GET', url: '/api/requests/media?feed=movies', headers: alice.headers });
      expect(res.statusCode).toBe(200);
      expect(discover).toHaveBeenCalledTimes(1);
      expect(ombi.state.calls.some((c) => c.path.startsWith('/api/v2/Search'))).toBe(false);
    });

    it('lets OMBI_PREFERRED hand browse and requests to Ombi', async () => {
      const { provider, discover } = seerrDouble();
      const { app: server, ombi, alice } = await setup({ seerr: provider, env: { OMBI_PREFERRED: 'true' } });
      const res = await server.inject({ method: 'GET', url: '/api/requests/media?feed=movies', headers: alice.headers });
      expect(res.statusCode).toBe(200);
      expect(discover).not.toHaveBeenCalled();
      expect(ombi.state.calls.some((c) => c.path.startsWith('/api/v2/Search/Movie/Popular'))).toBe(true);
    });

    it('keeps Seerr issue routes closed (404) while Ombi is the active backend', async () => {
      const { provider } = seerrDouble();
      const listMyIssues = vi.fn();
      const createIssue = vi.fn();
      Object.assign(provider, { listMyIssues, createIssue });
      const { app: server, alice } = await setup({ seerr: provider, env: { OMBI_PREFERRED: 'true' } });
      const list = await server.inject({ method: 'GET', url: '/api/requests/media/issues', headers: alice.headers });
      const make = await server.inject({
        method: 'POST',
        url: '/api/requests/media/issues',
        headers: alice.headers,
        payload: { mediaDbId: 5, issueType: 'video', message: 'Black screen' },
      });
      const thread = await server.inject({
        method: 'GET',
        url: '/api/requests/media/issues/101/comments',
        headers: alice.headers,
      });
      const comment = await server.inject({
        method: 'POST',
        url: '/api/requests/media/issues/101/comments',
        headers: alice.headers,
        payload: { body: 'x' },
      });
      expect([list.statusCode, make.statusCode, thread.statusCode, comment.statusCode]).toEqual([404, 404, 404, 404]);
      expect(listMyIssues).not.toHaveBeenCalled();
      expect(createIssue).not.toHaveBeenCalled();
    });
  });
});

describe('a fake second media request backend needs no core change', () => {
  const make = (id: string, priority: number, configured: boolean): MediaRequestBackend => ({
    id,
    label: id,
    priority,
    capabilities: { editSeasons: false, request4k: false, cancelOwn: true },
    isConfigured: () => configured,
    discover: async (params) => ({ configured: true, feed: params.feed, query: '', page: 1, totalPages: 0, results: [] }),
    discoverHome: async () => ({ configured: true, rows: [] }),
    getMediaDetail: async () => null,
    createRequest: async () => ({ ok: true, requestId: 1, status: 'pending',canCancel: true,cancelRemovesRecordOnly: false, }),
    listRequests: async () => ({ configured: true, scope: 'mine', totalResults: 0, requests: [], hasMore: false, seerrUrl: null }),
    deleteRequest: async () => ({ ok: true }),
  });

  it('activates the configured backend with the lowest priority', () => {
    const registry = createMediaBackendRegistry([make('slow', 50, true), make('fast', 5, true), make('off', 1, false)]);
    expect(registry.active()?.id).toBe('fast');
    expect(() => registry.register(make('fast', 1, true))).toThrow('already registered');
    expect(() => registry.register(make('Bad Id', 1, true))).toThrow('Invalid');
    expect(createMediaBackendRegistry([make('off', 1, false)]).active()).toBeUndefined();
  });

  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  it('serves the request routes from a registered fake backend ahead of Ombi', async () => {
    const created = vi.fn<MediaRequestBackend['createRequest']>(async (_user, input) => ({
      ok: true,
      requestId: input.mediaId,
      status: 'pending',canCancel: true,cancelRemovesRecordOnly: false,
    }));
    const backend: MediaRequestBackend = { ...make('fakeflix', 1, true), createRequest: created };
    const fake: IntegrationDescriptor = {
      slug: 'fakeflix',
      name: 'Fakeflix',
      description: 'invented request backend',
      categories: ['requests'],
      icon: 'film',
      envKeys: [],
      capabilities: [],
      register: { mediaBackends: (registry) => registry.register(backend) },
      create: () => ({}),
    };
    const ombi = createOmbi();
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', OMBI_URL, OMBI_API_KEY: OMBI_KEY });
    db = openDatabase(':memory:');
    const user = upsertUser(db, { plexUserId: '9001', username: 'alice', email: null, thumb: null, role: 'user' });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({ config, db, logger: false, integrations: registryWith(ombi.fetchImpl, [fake]) });
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, [CSRF_HEADER_NAME]: session.csrfToken },
      payload: { mediaType: 'tv' satisfies MediaRequestType, mediaId: 1396 },
    });
    expect(res.statusCode).toBe(201);
    expect(created).toHaveBeenCalledTimes(1);
    expect(ombi.state.calls.some((c) => c.method === 'POST')).toBe(false);
  });
});
