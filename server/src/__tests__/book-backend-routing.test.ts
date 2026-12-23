import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminBookRoutingResponseSchema,
  BookRequestRecordSchema,
  BookRequestsListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createAudiobookRequestDescriptor,
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  type CoreServices,
  type IntegrationDescriptor,
  type IntegrationRegistry,
} from '../integrations/index.js';
import { createBookMetadataClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  BOOK_FULFILMENT_ROUTING_KEY,
  BookFulfilmentError,
  createBookFulfilmentRegistry,
  isFallbackEligibleError,
  type BookFulfilmentBackend,
  type BookFulfilmentRoutingConfig,
} from '../services/bookFulfilment/index.js';
import type { AvailabilityWatcher, WatcherRegistry } from '../services/notifications/types.js';

const ABR_URL = 'http://192.168.1.20:8000';
const ABR_KEY = 'abr-routing-test-key';
const SHELFMARK_URL = 'http://192.168.1.10:8084';
const SHELFMARK_KEY = 'shelfmark-routing-test-key';
const ASIN = 'B08G9PRS1K';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface AbrMockState {
  statusOnCreate: number | 'network_error';
  calls: Array<{ method: string; path: string; body: unknown }>;
}

function createAbrMock(): { fetchImpl: typeof fetch; state: AbrMockState } {
  const state: AbrMockState = { statusOnCreate: 201, calls: [] };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    state.calls.push({
      method,
      path: `${url.pathname}${url.search}`,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    });
    if (url.pathname.endsWith('/note')) return new Response(null, { status: 204 });
    if (url.pathname.startsWith('/api/requests/') && method === 'POST') {
      if (state.statusOnCreate === 'network_error') {
        throw new TypeError('fetch failed');
      }
      if (state.statusOnCreate >= 400) {
        return json({ detail: `HTTP ${state.statusOnCreate}` }, state.statusOnCreate);
      }
      const asin = url.pathname.split('/').pop() ?? ASIN;
      return json(
        {
          book: {
            asin,
            title: 'Project Hail Mary',
            authors: ['Andy Weir'],
            narrators: [],
            cover_image: null,
            release_date: '2021-05-04T00:00:00Z',
            fulfilled: false,
          },
          requests: [],
        },
        201,
      );
    }
    return json({ detail: 'not found' }, 404);
  };
  return { fetchImpl, state };
}

interface ShelfmarkMockState {
  statusOnCreate: number | 'network_error';
  nextId: number;
  calls: Array<{ method: string; path: string; body: unknown }>;
}

function createShelfmarkMock(): { fetchImpl: typeof fetch; state: ShelfmarkMockState } {
  const state: ShelfmarkMockState = { statusOnCreate: 201, nextId: 40, calls: [] };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    state.calls.push({
      method,
      path: `${url.pathname}${url.search}`,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    });
    if (url.pathname === '/api/requests' && method === 'POST') {
      if (state.statusOnCreate === 'network_error') {
        throw new TypeError('ECONNREFUSED');
      }
      if (state.statusOnCreate >= 400) {
        return json({ error: `Shelfmark HTTP ${state.statusOnCreate}` }, state.statusOnCreate);
      }
      state.nextId += 1;
      return json({ id: state.nextId }, 201);
    }
    return json({}, 404);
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

function registryWith(
  abrFetch: typeof fetch,
  extras: readonly IntegrationDescriptor[] = [],
): IntegrationRegistry {
  const bound = createAudiobookRequestDescriptor({ fetchImpl: abrFetch });
  return createIntegrationRegistry([
    ...createDefaultIntegrationRegistry().list().map((d) => (d.slug === bound.slug ? bound : d)),
    ...extras,
  ]);
}

describe('book fulfilment registry routing and error classification', () => {
  const make = (
    id: string,
    priority: number,
    configured: boolean,
    kinds: BookFulfilmentBackend['kinds'],
  ): BookFulfilmentBackend => ({
    id,
    label: id,
    kinds,
    priority,
    isConfigured: () => configured,
    submit: async () => ({ ref: null, note: id }),
  });

  it('lists configured backends per kind in priority order and respects admin choice + fallback flag', () => {
    let routing: BookFulfilmentRoutingConfig = { ebook: 'auto', audiobook: 'auto', fallback: true };
    const registry = createBookFulfilmentRegistry(
      [
        make('shelfmark', 20, true, ['ebook', 'audiobook']),
        make('audiobookrequest', 10, true, ['audiobook']),
        make('disabled', 1, false, ['ebook', 'audiobook']),
        make('third', 15, true, ['ebook', 'audiobook']),
      ],
      { getRouting: () => routing },
    );

    expect(registry.listFor('audiobook').map((b) => b.id)).toEqual([
      'audiobookrequest',
      'third',
      'shelfmark',
    ]);
    expect(registry.listFor('ebook').map((b) => b.id)).toEqual(['third', 'shelfmark']);
    expect(registry.select('audiobook')?.id).toBe('audiobookrequest');
    expect(registry.select('ebook')?.id).toBe('third');

    routing = { ebook: 'shelfmark', audiobook: 'shelfmark', fallback: true };
    expect(registry.select('audiobook')?.id).toBe('shelfmark');
    expect(registry.candidates('audiobook').map((b) => b.id)).toEqual([
      'shelfmark',
      'audiobookrequest',
      'third',
    ]);

    routing = { ebook: 'shelfmark', audiobook: 'shelfmark', fallback: false };
    expect(registry.candidates('audiobook').map((b) => b.id)).toEqual(['shelfmark']);

    // Unconfigured saved preference falls back to priority order.
    routing = { ebook: 'disabled', audiobook: 'disabled', fallback: true };
    expect(registry.select('audiobook')?.id).toBe('audiobookrequest');
    expect(registry.select('ebook')?.id).toBe('third');
  });

  it('classifies connection/5xx errors as fallback-eligible and 4xx errors as non-fallback', () => {
    expect(isFallbackEligibleError(new TypeError('fetch failed'))).toBe(true);
    expect(isFallbackEligibleError(new BookFulfilmentError('timeout', null))).toBe(true);
    expect(isFallbackEligibleError(new BookFulfilmentError('bad gateway', 502))).toBe(true);
    expect(isFallbackEligibleError(new BookFulfilmentError('unavailable', 503))).toBe(true);
    expect(isFallbackEligibleError(new BookFulfilmentError('bad request', 400))).toBe(false);
    expect(isFallbackEligibleError(new BookFulfilmentError('forbidden', 403))).toBe(false);
    expect(isFallbackEligibleError(new BookFulfilmentError('unprocessable', 422))).toBe(false);
  });
});

describe('per-format book fulfilment routing API and fallback behaviour', () => {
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
    readonly shelfmark?: boolean;
    readonly shelfmarkAutoFulfill?: boolean;
    readonly shelfmarkFetch?: typeof fetch;
    readonly extra?: readonly IntegrationDescriptor[];
    readonly quotaEnv?: Record<string, string>;
  } = {}) {
    const abrConfigured = options.abr ?? true;
    const shelfmarkConfigured = options.shelfmark ?? true;
    const sink: { watchers?: WatcherRegistry; core?: CoreServices } = {};
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      ...(abrConfigured ? { AUDIOBOOKREQUEST_URL: ABR_URL, AUDIOBOOKREQUEST_API_KEY: ABR_KEY } : {}),
      ...(shelfmarkConfigured
        ? {
            SHELFMARK_URL,
            SHELFMARK_API_KEY: SHELFMARK_KEY,
            SHELFMARK_AUTO_FULFILL: options.shelfmarkAutoFulfill ? 'true' : 'false',
          }
        : {}),
    });

    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: '8001',
      username: 'admin-user',
      email: null,
      thumb: null,
      role: 'admin',
    });
    const reader = upsertUser(db, {
      plexUserId: '8002',
      username: 'reader-user',
      email: null,
      thumb: null,
      role: 'user',
    });
    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, config.sessionSecret);
    const readerSession = createSession(db, { userId: reader.id, ttlDays: 7 }, config.sessionSecret);

    const abr = createAbrMock();
    const shelfmark = createShelfmarkMock();
    const integrations = registryWith(abr.fetchImpl, [
      ...(options.extra ?? []),
      captureDescriptor(sink),
    ]);

    app = await buildApp({
      config,
      db,
      logger: false,
      integrations,
      bookMetadata: createBookMetadataClient({
        config,
        fetchImpl: options.shelfmarkFetch ?? shelfmark.fetchImpl,
      }),
      ...(options.quotaEnv ? { quotaEnv: options.quotaEnv } : {}),
    });

    return {
      app,
      db,
      admin,
      reader,
      abr,
      shelfmark,
      sink,
      adminHeaders: {
        cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      readerHeaders: {
        cookie: `${SESSION_COOKIE_NAME}=${readerSession.rawToken}`,
        [CSRF_HEADER_NAME]: readerSession.csrfToken,
      },
    };
  }

  const audiobookPayload = (over: Record<string, unknown> = {}) => ({
    kind: 'audiobook',
    externalId: `abr:${ASIN}`,
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    ...over,
  });

  const ebookPayload = (over: Record<string, unknown> = {}) => ({
    kind: 'ebook',
    externalId: 'shelfmark:312460',
    title: 'Dune',
    authors: ['Frank Herbert'],
    publishYear: 1965,
    provider: 'hardcover',
    ...over,
  });

  it('defaults to audiobook -> ABR and ebook -> Shelfmark when both are configured', async () => {
    const { app: server, db: database, abr, shelfmark, adminHeaders, readerHeaders } = await setup();

    const getRes = await server.inject({
      method: 'GET',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
    });
    expect(getRes.statusCode).toBe(200);
    const body = AdminBookRoutingResponseSchema.parse(getRes.json());
    expect(body.ebook).toBe('auto');
    expect(body.audiobook).toBe('auto');
    expect(body.fallback).toBe(true);
    expect(body.hasChoice).toBe(true);
    expect(body.configuredBackends).toEqual([
      { id: 'audiobookrequest', label: 'AudioBookRequest' },
      { id: 'shelfmark', label: 'Shelfmark' },
    ]);
    expect(body.kinds).toEqual([
      {
        kind: 'ebook',
        label: 'Ebooks',
        selected: 'auto',
        autoBackendId: 'shelfmark',
        autoBackendLabel: 'Shelfmark',
        backends: [{ id: 'shelfmark', label: 'Shelfmark' }],
      },
      {
        kind: 'audiobook',
        label: 'Audiobooks',
        selected: 'auto',
        autoBackendId: 'audiobookrequest',
        autoBackendLabel: 'AudioBookRequest',
        backends: [
          { id: 'audiobookrequest', label: 'AudioBookRequest' },
          { id: 'shelfmark', label: 'Shelfmark' },
        ],
      },
    ]);

    const audioRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload(),
    });
    expect(audioRes.statusCode).toBe(201);

    const ebookRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: ebookPayload(),
    });
    expect(ebookRes.statusCode).toBe(201);

    const rows = database
      .prepare('SELECT kind, fulfilment_backend, note FROM book_requests ORDER BY id')
      .all();
    expect(rows).toEqual([
      { kind: 'audiobook', fulfilment_backend: 'audiobookrequest', note: 'Sent to AudioBookRequest' },
      { kind: 'ebook', fulfilment_backend: 'shelfmark', note: 'Sent to Shelfmark (#41)' },
    ]);
    expect(abr.state.calls.some((c) => c.method === 'POST' && c.path === `/api/requests/${ASIN}`)).toBe(true);
    expect(shelfmark.state.calls).toHaveLength(1);
    expect(shelfmark.state.calls[0]?.body).toMatchObject({
      note: 'Requested by reader-user via Home Lobby',
    });
  });

  it('routes audiobooks to Shelfmark once admin selects Shelfmark, and persists in app_settings', async () => {
    const { app: server, db: database, abr, shelfmark, adminHeaders, readerHeaders } = await setup();

    const putRes = await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
      payload: { audiobook: 'shelfmark' },
    });
    expect(putRes.statusCode).toBe(200);
    const updated = AdminBookRoutingResponseSchema.parse(putRes.json());
    expect(updated.audiobook).toBe('shelfmark');
    expect(updated.ebook).toBe('auto');

    // Verify persisted in app_settings under book_fulfilment_routing
    const settingRow = database
      .prepare<[string], { value_json: string }>('SELECT value_json FROM app_settings WHERE key = ?')
      .get(BOOK_FULFILMENT_ROUTING_KEY);
    expect(JSON.parse(settingRow?.value_json ?? '{}')).toEqual({
      ebook: 'auto',
      audiobook: 'shelfmark',
      fallback: true,
    });

    const audioRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload(),
    });
    expect(audioRes.statusCode).toBe(201);
    expect(abr.state.calls).toEqual([]);
    expect(shelfmark.state.calls).toHaveLength(1);
    expect(shelfmark.state.calls[0]?.body).toMatchObject({
      note: 'Requested by reader-user via Home Lobby',
      book_data: { content_type: 'audiobook', title: 'Project Hail Mary' },
    });
    expect(database.prepare('SELECT fulfilment_backend, fulfilment_ref, note FROM book_requests').get()).toEqual({
      fulfilment_backend: 'shelfmark',
      fulfilment_ref: '41',
      note: 'Sent to Shelfmark (#41)',
    });
  });

  it('rejects ebook -> ABR (unsupported kind), unknown ids, non-admin access, and missing CSRF', async () => {
    const { app: server, adminHeaders, readerHeaders } = await setup();

    // ABR does not support ebooks
    const badKind = await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
      payload: { ebook: 'audiobookrequest' },
    });
    expect(badKind.statusCode).toBe(400);
    expect(badKind.json<{ error: string }>().error).toContain('does not support ebook');

    // Unknown backend id
    const unknown = await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
      payload: { audiobook: 'nonexistent' },
    });
    expect(unknown.statusCode).toBe(400);

    // Non-admin rejected on GET and PUT
    const userGet = await server.inject({
      method: 'GET',
      url: '/api/admin/book-routing',
      headers: readerHeaders,
    });
    expect(userGet.statusCode).toBe(403);

    const userPut = await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: readerHeaders,
      payload: { audiobook: 'shelfmark' },
    });
    expect(userPut.statusCode).toBe(403);

    // Missing CSRF token rejected on PUT
    const noCsrf = await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: { cookie: adminHeaders.cookie },
      payload: { audiobook: 'shelfmark' },
    });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('falls back to the next configured backend on 503 or connection error when fallback is on, recording the accepting backend', async () => {
    const { app: server, db: database, abr, shelfmark, adminHeaders, readerHeaders } = await setup();

    // 1. Default (ABR chosen) -> ABR returns 503 -> falls back to Shelfmark
    abr.state.statusOnCreate = 503;
    const res1 = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload(),
    });
    expect(res1.statusCode).toBe(201);
    expect(abr.state.calls.length).toBeGreaterThan(0);
    expect(shelfmark.state.calls).toHaveLength(1);
    expect(database.prepare('SELECT fulfilment_backend, note FROM book_requests WHERE id = 1').get()).toEqual({
      fulfilment_backend: 'shelfmark',
      note: 'Sent to Shelfmark (#41)',
    });

    // 2. Admin chooses Shelfmark -> Shelfmark throws connection error -> falls back to ABR
    await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
      payload: { audiobook: 'shelfmark' },
    });
    abr.state.statusOnCreate = 201;
    shelfmark.state.statusOnCreate = 'network_error';
    const res2 = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload({ title: 'The Martian', externalId: 'abr:B00B5HZGUG' }),
    });
    expect(res2.statusCode).toBe(201);
    expect(database.prepare('SELECT fulfilment_backend, fulfilment_ref, note FROM book_requests WHERE id = 2').get()).toEqual({
      fulfilment_backend: 'audiobookrequest',
      fulfilment_ref: 'B00B5HZGUG',
      note: 'Sent to AudioBookRequest',
    });
  });

  it('returns 502 with no fallback when fallback is disabled', async () => {
    const { app: server, db: database, abr, shelfmark, adminHeaders, readerHeaders } = await setup();

    await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
      payload: { fallback: false },
    });

    abr.state.statusOnCreate = 503;
    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload(),
    });
    expect(res.statusCode).toBe(502);
    expect(shelfmark.state.calls).toEqual([]);
    expect(database.prepare('SELECT COUNT(*) AS n FROM book_requests').get()).toEqual({ n: 0 });
    expect(database.prepare('SELECT COUNT(*) AS n FROM local_request_ledger').get()).toEqual({ n: 0 });
  });

  it('never falls back on 4xx validation/client errors even when fallback is on', async () => {
    const { app: server, db: database, abr, shelfmark, adminHeaders, readerHeaders } = await setup();

    // ABR 400 -> no fallback to Shelfmark
    abr.state.statusOnCreate = 400;
    const res1 = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload(),
    });
    expect(res1.statusCode).toBe(502);
    expect(shelfmark.state.calls).toEqual([]);

    // Shelfmark chosen + Shelfmark 403 -> no fallback to ABR
    await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
      payload: { audiobook: 'shelfmark', fallback: true },
    });
    abr.state.statusOnCreate = 201;
    abr.state.calls.length = 0;
    shelfmark.state.statusOnCreate = 403;

    const res2 = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload({ title: 'Another Audiobook' }),
    });
    expect(res2.statusCode).toBe(502);
    expect(abr.state.calls).toEqual([]);
    expect(database.prepare('SELECT COUNT(*) AS n FROM book_requests').get()).toEqual({ n: 0 });
  });

  it('reports hasChoice: false and auto when only Shelfmark is configured', async () => {
    const { app: server, adminHeaders, readerHeaders, shelfmark } = await setup({ abr: false, shelfmark: true });

    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
    });
    expect(res.statusCode).toBe(200);
    const body = AdminBookRoutingResponseSchema.parse(res.json());
    expect(body.hasChoice).toBe(false);
    expect(body.ebook).toBe('auto');
    expect(body.audiobook).toBe('auto');
    expect(body.configuredBackends).toEqual([{ id: 'shelfmark', label: 'Shelfmark' }]);

    const reqRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload(),
    });
    expect(reqRes.statusCode).toBe(201);
    expect(shelfmark.state.calls).toHaveLength(1);
  });

  it('keeps quotas and ledger accounting intact across routed and fallen-back requests', async () => {
    const { app: server, db: database, abr, shelfmark, reader, readerHeaders } = await setup({
      quotaEnv: { REQUEST_LIMIT_BOOKS_AUDIOBOOK: '1' },
    });

    // ABR 503 -> falls back to Shelfmark -> counts 1 in ledger
    abr.state.statusOnCreate = 503;
    const first = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload(),
    });
    expect(first.statusCode).toBe(201);
    expect(shelfmark.state.calls).toHaveLength(1);

    // Second request blocked by quota BEFORE contacting either backend
    const abrCallsBefore = abr.state.calls.length;
    const second = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: audiobookPayload({ title: 'Second Audiobook', externalId: 'abr:B0SECOND01' }),
    });
    expect(second.statusCode).toBe(429);
    expect(abr.state.calls).toHaveLength(abrCallsBefore);
    expect(shelfmark.state.calls).toHaveLength(1);
    expect(
      database.prepare('SELECT COUNT(*) AS n FROM local_request_ledger WHERE user_id = ?').get(reader.id),
    ).toEqual({ n: 1 });
  });

  it('preserves Shelfmark async auto-fulfil behaviour through the registered backend', async () => {
    const shelfmarkAutoFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/config') && method === 'GET') {
        return json({
          release_search_timeout: 30,
          default_release_source: 'prowlarr',
          default_release_source_audiobook: 'prowlarr',
          default_language: ['en'],
        });
      }
      if (url.includes('/api/releases?') && method === 'GET') {
        return json({
          releases: [
            {
              source: 'prowlarr',
              source_id: 'nzb-312460',
              title: 'Frank.Herbert-Dune.epub',
              protocol: 'nzb',
              size_bytes: 4_500_000,
              download_url: 'https://nzb.example/dl/312460',
            },
          ],
        });
      }
      if (url.endsWith('/api/releases/download') && method === 'POST') {
        return json({ status: 'queued' }, 200);
      }
      return json({}, 404);
    });

    const { app: server, db: database, readerHeaders } = await setup({
      abr: false,
      shelfmark: true,
      shelfmarkAutoFulfill: true,
      shelfmarkFetch: shelfmarkAutoFetch,
    });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: ebookPayload(),
    });
    expect(res.statusCode).toBe(201);
    const created = BookRequestRecordSchema.parse(res.json<{ request: unknown }>().request);
    expect(created.status).toBe('pending');
    expect(created.note).toBe('Searching Shelfmark...');
    expect(database.prepare('SELECT fulfilment_backend FROM book_requests WHERE id = ?').get(created.id)).toEqual({
      fulfilment_backend: 'shelfmark',
    });

    await vi.waitFor(async () => {
      const listRes = await server.inject({
        method: 'GET',
        url: '/api/requests/books',
        headers: readerHeaders,
      });
      const list = BookRequestsListResponseSchema.parse(listRes.json());
      expect(list.requests[0]?.status).toBe('approved');
      expect(list.requests[0]?.note).toBe('Auto-queued in Shelfmark');
    });
  });

  it('exposes a fake third backend registered via descriptor in admin choices and routes to it', async () => {
    const thirdSubmit = vi.fn<BookFulfilmentBackend['submit']>(async () => ({
      ref: 'readarr-77',
      note: 'Sent to Readarr',
    }));
    const fulfilled = new Set<string>(['readarr-77']);
    const thirdBackend: BookFulfilmentBackend = {
      id: 'readarr',
      label: 'Readarr',
      kinds: ['ebook', 'audiobook'],
      priority: 30,
      isConfigured: () => true,
      submit: thirdSubmit,
      listFulfilled: async () => fulfilled,
    };
    const thirdDescriptor: IntegrationDescriptor = {
      slug: 'readarr',
      name: 'Readarr',
      description: 'Fake third book fulfilment backend',
      categories: ['books', 'audiobooks'],
      icon: 'book',
      envKeys: [],
      capabilities: ['book_requests'],
      register: {
        bookFulfilment: (registry) => registry.register(thirdBackend),
      },
      create: () => ({}),
    };

    const { app: server, db: database, abr, shelfmark, sink, adminHeaders, readerHeaders } = await setup({
      extra: [thirdDescriptor],
    });

    const getRes = await server.inject({
      method: 'GET',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
    });
    expect(getRes.statusCode).toBe(200);
    const routing = AdminBookRoutingResponseSchema.parse(getRes.json());
    expect(routing.hasChoice).toBe(true);
    expect(routing.kinds.find((k) => k.kind === 'ebook')?.backends.map((b) => b.id)).toEqual([
      'shelfmark',
      'readarr',
    ]);
    expect(routing.kinds.find((k) => k.kind === 'audiobook')?.backends.map((b) => b.id)).toEqual([
      'audiobookrequest',
      'shelfmark',
      'readarr',
    ]);

    const putRes = await server.inject({
      method: 'PUT',
      url: '/api/admin/book-routing',
      headers: adminHeaders,
      payload: { ebook: 'readarr', audiobook: 'readarr' },
    });
    expect(putRes.statusCode).toBe(200);

    const postRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: readerHeaders,
      payload: ebookPayload(),
    });
    expect(postRes.statusCode).toBe(201);
    expect(thirdSubmit).toHaveBeenCalledTimes(1);
    expect(abr.state.calls).toEqual([]);
    expect(shelfmark.state.calls).toEqual([]);
    expect(database.prepare('SELECT fulfilment_backend, fulfilment_ref, note FROM book_requests').get()).toEqual({
      fulfilment_backend: 'readarr',
      fulfilment_ref: 'readarr-77',
      note: 'Sent to Readarr',
    });

    // Watcher picks up completion for the fake third backend too.
    const watcher = sink.watchers?.list().find((w: AvailabilityWatcher) => w.id === 'book-fulfilment');
    const notify = sink.core?.notifications.notify;
    if (!watcher || !notify) throw new Error('watcher or notify missing');
    await watcher.run({ notify, logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } });
    expect(database.prepare('SELECT status FROM book_requests').get()).toEqual({ status: 'available' });
  });
});
