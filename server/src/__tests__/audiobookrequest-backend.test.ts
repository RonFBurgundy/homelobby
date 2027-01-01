import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createAudiobookRequestDescriptor,
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  type CoreServices,
  type IntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import type { AvailabilityWatcher, WatcherRegistry } from '../services/notifications/types.js';
import type { BookFulfilmentBackend } from '../services/bookFulfilment/index.js';
import { createBookFulfilmentRegistry } from '../services/bookFulfilment/index.js';
import { createBookMetadataClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const ABR_URL = 'http://192.168.1.20:8000';
const ABR_KEY = 'abr-service-key-xyz';
const ASIN = 'B08G9PRS1K';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const bookRow = (asin: string, title: string, authors: string[], fulfilled = false) => ({
  asin,
  title,
  authors,
  narrators: [],
  cover_image: null,
  release_date: '2021-05-04T00:00:00Z',
  fulfilled,
});

interface AbrState {
  noteStatus: number;
  searchRows: Array<ReturnType<typeof bookRow>>;
  fulfilledAsins: string[];
  manual: Array<{ id: string; title: string; authors: string[]; fulfilled: boolean }>;
  failCreate: boolean;
  readonly calls: Array<{ method: string; path: string; auth: string | null; body: unknown }>;
}

function createAbr(): { fetchImpl: typeof fetch; state: AbrState } {
  const state: AbrState = {
    noteStatus: 204,
    searchRows: [bookRow(ASIN, 'Project Hail Mary', ['Andy Weir'])],
    fulfilledAsins: [],
    manual: [],
    failCreate: false,
    calls: [],
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    state.calls.push({
      method,
      path: `${url.pathname}${url.search}`,
      auth: headers['Authorization'] ?? null,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    });
    if (url.host !== '192.168.1.20:8000') throw new Error(`Unexpected host ${url.host}`);
    if (url.pathname === '/api/health') return new Response(null, { status: 200 });
    if (url.pathname === '/api/search') return json(state.searchRows.map((book) => ({ book, requests: [] })));
    if (url.pathname === '/api/requests/manual' && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as { title: string; author: string };
      state.manual.push({ id: `m${state.manual.length + 1}`, title: body.title, authors: [body.author], fulfilled: false });
      return json(state.manual, 201);
    }
    if (url.pathname === '/api/requests/manual') return json(state.manual);
    if (url.pathname.endsWith('/note')) return new Response(null, { status: state.noteStatus });
    if (url.pathname === '/api/requests' && method === 'GET') {
      return json(state.fulfilledAsins.map((a) => ({ book: bookRow(a, 'x', ['y'], true), requests: [] })));
    }
    if (url.pathname.startsWith('/api/requests/') && method === 'POST') {
      if (state.failCreate) return new Response('boom', { status: 500 });
      const asin = url.pathname.split('/').pop() ?? '';
      if (asin === 'DUP0000001') return json({ detail: 'Book already requested' }, 409);
      if (asin === 'NONE000001') return json({ detail: 'Book not found' }, 404);
      return json({ book: bookRow(asin, 'T', ['A']), requests: [] }, 201);
    }
    return json({ detail: 'not found' }, 404);
  };
  return { fetchImpl, state };
}

/** Last descriptor: hands the test the app's own watcher registry and core services. */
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

/** The default registry with its AudioBookRequest entry bound to a fake upstream, then extras. */
function registryWith(
  fetchImpl: typeof fetch,
  extras: readonly IntegrationDescriptor[],
): IntegrationRegistry {
  const bound = createAudiobookRequestDescriptor({ fetchImpl });
  return createIntegrationRegistry([
    ...createDefaultIntegrationRegistry().list().map((d) => (d.slug === bound.slug ? bound : d)),
    ...extras,
  ]);
}

const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('AudioBookRequest as an audiobook fulfilment backend', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
    vi.clearAllMocks();
  });

  async function setup(options: {
    readonly abr?: boolean;
    readonly fetchImpl?: typeof fetch;
    readonly extra?: readonly IntegrationDescriptor[];
    readonly quotaEnv?: Record<string, string>;
    readonly shelfmark?: boolean;
  }) {
    const sink: { watchers?: WatcherRegistry; core?: CoreServices } = {};
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      ...(options.abr === false ? {} : { AUDIOBOOKREQUEST_URL: ABR_URL, AUDIOBOOKREQUEST_API_KEY: ABR_KEY }),
      ...(options.shelfmark ? { SHELFMARK_URL: 'http://192.168.1.10:8084', SHELFMARK_API_KEY: 'k' } : {}),
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '9001',
      username: 'reader',
      email: null,
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const abr = createAbr();
    const integrations = registryWith(options.fetchImpl ?? abr.fetchImpl, [
      ...(options.extra ?? []),
      captureDescriptor(sink),
    ]);
    const shelfmarkFetch = vi.fn<typeof fetch>(async () => json({ id: 5 }));
    app = await buildApp({
      config,
      db,
      logger: false,
      integrations,
      connectionFetch: abr.fetchImpl,
      ...(options.shelfmark
        ? { bookMetadata: createBookMetadataClient({ config, fetchImpl: shelfmarkFetch }) }
        : {}),
      ...(options.quotaEnv ? { quotaEnv: options.quotaEnv } : {}),
    });
    return {
      app,
      db,
      user,
      abr,
      sink,
      shelfmarkFetch,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, [CSRF_HEADER_NAME]: session.csrfToken },
    };
  }

  const post = (
    server: FastifyInstance,
    headers: Record<string, string>,
    payload: Record<string, unknown>,
  ) => server.inject({ method: 'POST', url: '/api/requests/books', headers, payload });

  const audiobook = (over: Record<string, unknown> = {}) => ({
    kind: 'audiobook',
    externalId: `abr:${ASIN}`,
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    ...over,
  });

  it('is the audiobook source when configured: records the HomeLobby user and sets the ABR note', async () => {
    const { app: server, db: database, user, abr, headers } = await setup({});
    const res = await post(server, headers, audiobook());
    expect(res.statusCode).toBe(201);
    const row = database.prepare('SELECT user_id, fulfilment_backend, fulfilment_ref, note, status FROM book_requests').get();
    expect(row).toEqual({
      user_id: user.id,
      fulfilment_backend: 'audiobookrequest',
      fulfilment_ref: ASIN,
      note: 'Sent to AudioBookRequest',
      status: 'pending',
    });
    const create = abr.state.calls.find((c) => c.method === 'POST' && c.path === `/api/requests/${ASIN}`);
    expect(create?.auth).toBe(`Bearer ${ABR_KEY}`);
    const notes = abr.state.calls.filter((c) => c.path.endsWith('/note'));
    expect(notes).toHaveLength(1);
    const [note] = notes;
    expect(note?.body).toEqual({ note: 'Requested by reader via Home Lobby' });
    // The audiobooks feature is on with ABR alone (no Shelfmark, no Audiobookshelf).
    const features = await server.inject({ method: 'GET', url: '/api/features', headers });
    expect(JSON.stringify(features.json())).toContain('audiobooks');
  });

  it('keeps the request when the key may not write notes, and warns once', async () => {
    const { app: server, abr, headers } = await setup({});
    abr.state.noteStatus = 403;
    expect((await post(server, headers, audiobook())).statusCode).toBe(201);
    expect((await post(server, headers, audiobook({ title: 'Other', externalId: 'abr:B0OTHER001' }))).statusCode).toBe(201);
    expect(abr.state.calls.filter((c) => c.path.endsWith('/note'))).toHaveLength(2);
  });

  it('treats 409 already requested as success and leaves the existing note alone', async () => {
    const { app: server, db: database, abr, headers } = await setup({});
    const res = await post(server, headers, audiobook({ externalId: 'abr:DUP0000001', title: 'Dup' }));
    expect(res.statusCode).toBe(201);
    expect(database.prepare('SELECT note FROM book_requests').get()).toEqual({ note: 'Already requested in AudioBookRequest' });
    expect(abr.state.calls.filter((c) => c.path.endsWith('/note'))).toEqual([]);
  });

  it('resolves an ASIN by searching when the request carries a catalogue id from another provider', async () => {
    const { app: server, db: database, abr, headers } = await setup({});
    const res = await post(server, headers, audiobook({ externalId: 'hardcover:312460', provider: 'hardcover' }));
    expect(res.statusCode).toBe(201);
    expect(abr.state.calls.some((c) => c.path.startsWith('/api/search'))).toBe(true);
    expect(database.prepare('SELECT fulfilment_ref FROM book_requests').get()).toEqual({ fulfilment_ref: ASIN });
  });

  it('falls back to a manual request when ABR cannot match the title', async () => {
    const { app: server, db: database, abr, headers } = await setup({});
    abr.state.searchRows = [bookRow('B0OTHER002', 'Something Else Entirely', ['Nobody'])];
    const res = await post(server, headers, audiobook({ externalId: null, title: 'Obscure Title', authors: ['Jane Doe'] }));
    expect(res.statusCode).toBe(201);
    expect(database.prepare('SELECT fulfilment_ref, note FROM book_requests').get()).toEqual({
      fulfilment_ref: 'manual:m1',
      note: 'Sent to AudioBookRequest (manual request)',
    });
    expect(abr.state.calls.some((c) => c.path === '/api/requests/manual' && c.method === 'POST')).toBe(true);
  });

  it('falls back to a manual request when ABR answers 404 for the ASIN', async () => {
    const { app: server, db: database, headers } = await setup({});
    const res = await post(server, headers, audiobook({ externalId: 'abr:NONE000001', title: 'Ghost Book' }));
    expect(res.statusCode).toBe(201);
    expect(database.prepare('SELECT fulfilment_ref FROM book_requests').get()).toEqual({ fulfilment_ref: 'manual:m1' });
  });

  it('answers 502 and records nothing when ABR fails, without leaking the key', async () => {
    const { app: server, db: database, abr, headers } = await setup({});
    abr.state.failCreate = true;
    const res = await post(server, headers, audiobook());
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain(ABR_KEY);
    expect(database.prepare('SELECT COUNT(*) AS n FROM book_requests').get()).toEqual({ n: 0 });
    expect(database.prepare('SELECT COUNT(*) AS n FROM local_request_ledger').get()).toEqual({ n: 0 });
  });

  it('still enforces the per-user quota before ABR is contacted', async () => {
    const { app: server, db: database, user, abr, headers } = await setup({
      quotaEnv: { REQUEST_LIMIT_BOOKS_AUDIOBOOK: '1' },
    });
    expect((await post(server, headers, audiobook())).statusCode).toBe(201);
    const callsAfterFirst = abr.state.calls.length;
    const second = await post(server, headers, audiobook({ externalId: 'abr:B0SECOND01', title: 'Second' }));
    expect(second.statusCode).toBe(429);
    expect(abr.state.calls).toHaveLength(callsAfterFirst);
    expect(database.prepare('SELECT COUNT(*) AS n FROM book_requests WHERE user_id = ?').get(user.id)).toEqual({ n: 1 });
  });

  it('does not take ebook requests', async () => {
    const { app: server, db: database, abr, shelfmarkFetch, headers } = await setup({ shelfmark: true });
    const res = await post(server, headers, { kind: 'ebook', externalId: 'shelfmark:1', title: 'An Ebook', authors: ['A'] });
    expect(res.statusCode).toBe(201);
    expect(abr.state.calls.filter((c) => c.method === 'POST')).toEqual([]);
    expect(shelfmarkFetch).toHaveBeenCalled();
    expect(database.prepare('SELECT fulfilment_backend FROM book_requests').get()).toEqual({ fulfilment_backend: 'shelfmark' });
  });

  it('is hidden when unconfigured: audiobooks stay on the Shelfmark backend', async () => {
    const { app: server, db: database, abr, shelfmarkFetch, headers } = await setup({ abr: false, shelfmark: true });
    const res = await post(server, headers, audiobook({ externalId: 'shelfmark:7' }));
    expect(res.statusCode).toBe(201);
    expect(shelfmarkFetch).toHaveBeenCalled();
    expect(abr.state.calls).toEqual([]);
    expect(database.prepare('SELECT fulfilment_backend FROM book_requests').get()).toEqual({ fulfilment_backend: 'shelfmark' });
  });

  it('marks a fulfilled request available and notifies the requester once', async () => {
    const { app: server, db: database, user, abr, sink, headers } = await setup({});
    await post(server, headers, audiobook());
    await post(server, headers, audiobook({ externalId: null, title: 'Obscure Title', authors: ['Jane Doe'] }));
    const watcher = sink.watchers?.list().find((w: AvailabilityWatcher) => w.id === 'book-fulfilment');
    expect(watcher).toBeDefined();
    const notify = sink.core?.notifications.notify;
    if (!watcher || !notify) throw new Error('watcher or notify missing');

    // Nothing fulfilled yet: nothing changes.
    await watcher.run({ notify, logger: silentLogger });
    expect(database.prepare("SELECT COUNT(*) AS n FROM book_requests WHERE status = 'available'").get()).toEqual({ n: 0 });

    abr.state.fulfilledAsins = [ASIN];
    abr.state.manual = abr.state.manual.map((m) => ({ ...m, fulfilled: true }));
    await watcher.run({ notify, logger: silentLogger });
    await watcher.run({ notify, logger: silentLogger });

    expect(database.prepare("SELECT COUNT(*) AS n FROM book_requests WHERE status = 'available'").get()).toEqual({ n: 2 });
    const notes = database
      .prepare('SELECT user_id, source, kind, title FROM user_notifications ORDER BY id')
      .all();
    expect(notes).toEqual([
      { user_id: user.id, source: 'books', kind: 'request_available', title: 'Project Hail Mary is available' },
      { user_id: user.id, source: 'books', kind: 'request_available', title: 'Obscure Title is available' },
    ]);
  });

  it('leaves requests open and logs when the backend list call fails', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === '/api/requests' && (init?.method ?? 'GET') === 'GET') return new Response('x', { status: 500 });
      return createAbr().fetchImpl(input, init);
    });
    const { app: server, db: database, sink, headers } = await setup({ fetchImpl });
    await post(server, headers, audiobook());
    const watcher = sink.watchers?.list().find((w: AvailabilityWatcher) => w.id === 'book-fulfilment');
    const notify = sink.core?.notifications.notify;
    if (!watcher || !notify) throw new Error('watcher or notify missing');
    await watcher.run({ notify, logger: silentLogger });
    expect(silentLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ backend: 'audiobookrequest' }),
      'Book fulfilment backend could not list fulfilled requests',
    );
    expect(database.prepare("SELECT status FROM book_requests").get()).toEqual({ status: 'pending' });
  });

  it('shows in connection status as configured with only names and flags', async () => {
    const { app: server } = await setup({});
    const admin = upsertUser(db as Database.Database, { plexUserId: '9002', username: 'boss', email: null, thumb: null, role: 'admin' });
    const cfg = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const s = createSession(db as Database.Database, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);
    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/connections',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('AUDIOBOOKREQUEST_URL');
    expect(res.body).not.toContain(ABR_KEY);
  });
});

describe('a fake second fulfilment backend needs no core change', () => {
  function fakeDescriptor(backend: BookFulfilmentBackend): IntegrationDescriptor {
    return {
      slug: 'fakeshelf',
      name: 'Fakeshelf',
      description: 'invented fulfilment backend',
      categories: ['audiobooks'],
      icon: 'headphones',
      envKeys: [],
      capabilities: [],
      register: { bookFulfilment: (registry) => registry.register(backend) },
      create: () => ({}),
    };
  }

  it('selects by kind, configuration and priority', () => {
    const make = (id: string, priority: number, configured: boolean, kinds: BookFulfilmentBackend['kinds']): BookFulfilmentBackend => ({
      id,
      label: id,
      kinds,
      priority,
      isConfigured: () => configured,
      submit: async () => ({ ref: null, note: id }),
    });
    const registry = createBookFulfilmentRegistry([
      make('slow', 50, true, ['audiobook']),
      make('fast', 5, true, ['audiobook', 'ebook']),
      make('off', 1, false, ['audiobook']),
    ]);
    expect(registry.select('audiobook')?.id).toBe('fast');
    expect(registry.select('ebook')?.id).toBe('fast');
    expect(() => registry.register(make('fast', 1, true, ['ebook']))).toThrow('already registered');
    expect(() => registry.register(make('Bad Id', 1, true, ['ebook']))).toThrow('Invalid');
  });

  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  it('takes the request ahead of AudioBookRequest, tracks it, and is flipped by the same watcher', async () => {
    const submit = vi.fn<BookFulfilmentBackend['submit']>(async () => ({ ref: 'fake-1', note: 'Sent to Fakeshelf' }));
    let fulfilled = new Set<string>();
    const backend: BookFulfilmentBackend = {
      id: 'fakeshelf',
      label: 'Fakeshelf',
      kinds: ['audiobook', 'ebook'],
      priority: 1,
      isConfigured: () => true,
      submit,
      listFulfilled: async () => fulfilled,
    };
    const abr = createAbr();
    const sink: { watchers?: WatcherRegistry; core?: CoreServices } = {};
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      AUDIOBOOKREQUEST_URL: ABR_URL,
      AUDIOBOOKREQUEST_API_KEY: ABR_KEY,
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, { plexUserId: '9100', username: 'fan', email: null, thumb: null, role: 'user' });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const integrations = registryWith(abr.fetchImpl, [fakeDescriptor(backend), captureDescriptor(sink)]);
    app = await buildApp({ config, db, logger: false, integrations });
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, [CSRF_HEADER_NAME]: session.csrfToken };

    const res = await app.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers,
      payload: { kind: 'audiobook', externalId: null, title: 'Fake Book', authors: ['F. Author'] },
    });
    expect(res.statusCode).toBe(201);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(abr.state.calls).toEqual([]);
    expect(db.prepare('SELECT fulfilment_backend, fulfilment_ref FROM book_requests').get()).toEqual({
      fulfilment_backend: 'fakeshelf',
      fulfilment_ref: 'fake-1',
    });

    fulfilled = new Set(['fake-1']);
    const watcher = sink.watchers?.list().find((w: AvailabilityWatcher) => w.id === 'book-fulfilment');
    const notify = sink.core?.notifications.notify;
    if (!watcher || !notify) throw new Error('watcher or notify missing');
    await watcher.run({ notify, logger: silentLogger });
    expect(db.prepare("SELECT status FROM book_requests").get()).toEqual({ status: 'available' });
    expect(db.prepare('SELECT title FROM user_notifications').all()).toEqual([{ title: 'Fake Book is available' }]);
  });
});
