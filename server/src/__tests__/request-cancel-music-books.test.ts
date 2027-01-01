import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookRequestRecordSchema,
  BookRequestsListResponseSchema,
  MusicRequestsListResponseSchema,
  RecentRequestItemSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createAudiobookRequestDescriptor,
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import { createBookMetadataClient, createTrackseerrClient } from '../providers/index.js';
import { createAudiobookRequestClient } from '../providers/audiobookrequest.js';
import { createAudiobookRequestBackend } from '../services/bookFulfilment/sources/audiobookrequest.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { BookFulfilmentBackend } from '../services/bookFulfilment/index.js';
import type { DomainCacheInvalidator } from '../services/requests/types.js';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const OWNER = '55501';
const OTHER = '55502';
const ADMIN = '10001';
type Viewer = 'owner' | 'other' | 'admin';
const VIEWERS: readonly Viewer[] = ['owner', 'other', 'admin'];

interface MusicRow {
  readonly id: string;
  readonly user_id: string;
  readonly item_type: string;
  readonly title: string;
  readonly artist: string;
  readonly status: string;
  readonly batch_id?: string;
  readonly foreign_id?: string;
}

/** TrackSeerr with its own DELETE rules: non-admin non-owner 404, non-admin non-pending 400. */
function createTrackseerrFake(initial: readonly MusicRow[]) {
  const rows = new Map(initial.map((r) => [r.id, r]));
  const deletes: string[] = [];
  const failing = new Set<string>();
  /** Who TrackSeerr itself treats as an admin, independent of the Home Lobby role. */
  const admins = new Set<string>([ADMIN]);
  const profile = { status: 200, calls: 0 };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const caller = (init?.headers as Record<string, string>)['X-Api-User'] ?? '';
    const isAdmin = admins.has(caller);
    if (url.pathname === '/api/users/me') {
      profile.calls += 1;
      if (profile.status !== 200) return json({ detail: 'boom' }, profile.status);
      return json({ id: caller, is_admin: isAdmin, permissions: isAdmin ? 1 : 2 });
    }
    if (url.pathname === '/api/requests') {
      return json({ requests: [...rows.values()].filter((r) => isAdmin || r.user_id === caller) });
    }
    if (init?.method === 'DELETE') {
      const row = rows.get(url.pathname.split('/').pop() ?? '');
      if (!row || (!isAdmin && row.user_id !== caller)) return json({ detail: 'Not found' }, 404);
      if (!isAdmin && row.status !== 'pending') return json({ detail: 'Only pending' }, 400);
      if (failing.has(row.id)) return json({ detail: 'boom' }, 500);
      deletes.push(row.id);
      rows.delete(row.id);
      return new Response(null, { status: 204 });
    }
    return json({ detail: 'not found' }, 404);
  };
  return { rows, deletes, failing, admins, profile, fetchImpl };
}

function fakeBackend(cancel: (ref: string) => Promise<void>): BookFulfilmentBackend {
  return {
    id: 'fakebackend',
    label: 'Fake Backend',
    kinds: ['ebook'],
    priority: 1,
    isConfigured: () => true,
    submit: async () => ({ ref: 'fake-1', note: 'sent' }),
    cancel,
  };
}

function backendDescriptor(backend: BookFulfilmentBackend): IntegrationDescriptor {
  return {
    slug: 'fakebackend',
    name: 'Fake Backend',
    description: 'test backend',
    categories: ['utilities'],
    icon: 'sparkles',
    envKeys: [],
    capabilities: [],
    register: { bookFulfilment: (registry) => registry.register(backend) },
    create: () => ({}),
  };
}

function createAbrFake() {
  const deletes: string[] = [];
  const state: { deleteStatus: number; holdDelete: Promise<void> | null; posts: number } = {
    deleteStatus: 204,
    holdDelete: null,
    posts: 0,
  };
  /** ASINs AudioBookRequest currently holds a request for. */
  const held = new Set<string>();
  const fulfilled = new Set<string>();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const asin = url.pathname.split('/').pop() ?? '';
    const row = (id: string) => ({ book: { asin: id, title: 'T' } });
    if (init?.method === 'DELETE') {
      deletes.push(url.pathname);
      if (state.holdDelete) await state.holdDelete;
      if (state.deleteStatus === 204) held.delete(asin);
      return new Response(null, { status: state.deleteStatus });
    }
    if (init?.method === 'POST' && url.pathname === `/api/requests/${asin}`) {
      state.posts += 1;
      if (held.has(asin)) return json({ detail: 'exists' }, 409);
      held.add(asin);
      return json(row(asin), 201);
    }
    if (url.pathname === '/api/requests' && url.searchParams.get('filter') === 'fulfilled') {
      return json([...fulfilled].map(row));
    }
    return json([]);
  };
  return { deletes, state, held, fulfilled, fetchImpl };
}

describe('request cancel rules for music and books', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(options: {
    readonly music?: ReturnType<typeof createTrackseerrFake>;
    readonly extra?: readonly IntegrationDescriptor[];
    /** False leaves Shelfmark and AudioBookRequest unconfigured. */
    readonly bookBackends?: boolean;
  } = {}) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TRACKSEERR_URL: 'http://192.168.1.10:5250',
      TRACKSEERR_API_KEY: 'ts-key',
      ...(options.bookBackends === false
        ? {}
        : {
            SHELFMARK_URL: 'http://192.168.1.10:8084',
            SHELFMARK_API_KEY: 'sm-key',
            AUDIOBOOKREQUEST_URL: 'http://192.168.1.20:8000',
            AUDIOBOOKREQUEST_API_KEY: 'abr-key',
          }),
    });
    const database = openDatabase(':memory:');
    db = database;
    const abr = createAbrFake();
    const bound = createAudiobookRequestDescriptor({ fetchImpl: abr.fetchImpl });
    const server = await buildApp({
      config,
      db: database,
      logger: false,
      integrations: createIntegrationRegistry([
        ...createDefaultIntegrationRegistry().list().map((d) => (d.slug === bound.slug ? bound : d)),
        ...(options.extra ?? []),
      ]),
      trackseerr: createTrackseerrClient({ config, fetchImpl: options.music?.fetchImpl ?? (async () => json({ requests: [] })) }),
      bookMetadata: createBookMetadataClient({ config, fetchImpl: async () => json({}) }),
      connectionFetch: abr.fetchImpl,
    });
    app = server;

    const signIn = (plexUserId: string, role: 'user' | 'admin') => {
      const user = upsertUser(database, { plexUserId, username: `u${plexUserId}`, email: null, thumb: null, role });
      const session = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      return {
        user,
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
          [CSRF_HEADER_NAME]: session.csrfToken,
        },
      };
    };
    // The first account becomes the instance owner, so create the admin first.
    const admin = signIn(ADMIN, 'admin');
    const owner = signIn(OWNER, 'user');
    const other = signIn(OTHER, 'user');
    const users = { admin, owner, other };

    const del = (viewer: Viewer, url: string) =>
      server.inject({ method: 'DELETE', url, headers: users[viewer].headers });

    /** The flags a viewer's feed item carries; absent items cannot be cancelled. */
    async function feedFlags(viewer: Viewer, sourceId: string, itemId: string) {
      const res = await server.inject({
        method: 'GET',
        url: `/api/requests/item/${sourceId}/${encodeURIComponent(itemId)}`,
        headers: { ...users[viewer].headers, 'cache-control': 'no-cache' },
      });
      if (res.statusCode === 404) return { canCancel: false, cancelRemovesRecordOnly: false };
      const item = RecentRequestItemSchema.parse(res.json());
      return { canCancel: item.canCancel, cancelRemovesRecordOnly: item.cancelRemovesRecordOnly };
    }

    return { server, database, users, del, feedFlags, abr };
  }

  type Harness = Awaited<ReturnType<typeof setup>>;

  async function postBook(h: Harness) {
    const res = await h.server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: h.users.owner.headers,
      payload: { kind: 'ebook', title: 'New Book', authors: ['A'] },
    });
    expect(res.statusCode, res.body).toBe(201);
    return BookRequestRecordSchema.parse((res.json() as { request: unknown }).request);
  }

  function insertBook(
    h: Harness,
    over: {
      readonly id: number;
      readonly userId: number;
      readonly status?: string;
      readonly backend?: string | null;
      readonly ref?: string | null;
    },
  ): void {
    h.database
      .prepare(
        `INSERT INTO book_requests (id, user_id, kind, title, authors, status, note, created_at, updated_at, fulfilment_backend, fulfilment_ref)
         VALUES (?, ?, 'audiobook', ?, '["A"]', ?, '', ?, ?, ?, ?)`,
      )
      .run(
        over.id,
        over.userId,
        `Book ${over.id}`,
        over.status ?? 'pending',
        '2026-01-01T00:00:00.000Z',
        '2026-01-01T00:00:00.000Z',
        over.backend ?? null,
        over.ref ?? null,
      );
  }

  const bookExists = (h: Harness, id: number): boolean =>
    h.database.prepare('SELECT 1 FROM book_requests WHERE id = ?').get(id) !== undefined;

  it.each(['pending', 'approved', 'downloading', 'failed', 'declined', 'completed', 'requested'])(
    'TrackSeerr %s: list canCancel equals DELETE success for every role and owner',
    async (status) => {
      const rows: MusicRow[] = [OWNER, ADMIN].map((userId) => ({
        id: `r-${userId}`,
        user_id: userId,
        item_type: 'album',
        title: 'T',
        artist: 'A',
        status,
      }));
      const music = createTrackseerrFake(rows);
      const h = await setup({ music });

      for (const viewer of VIEWERS) {
        for (const row of rows) {
          const isAdmin = viewer === 'admin';
          const isOwner = h.users[viewer].user.plexUserId === row.user_id;
          const refused = isAdmin || isOwner ? 403 : 404;
          const expected =
            status === 'completed' ? false : isAdmin || (isOwner && status === 'pending');

          const list = await h.server.inject({
            method: 'GET',
            url: '/api/requests/music/requests?scope=all',
            headers: h.users[viewer].headers,
          });
          const record = MusicRequestsListResponseSchema.parse(list.json()).requests.find((r) => r.id === row.id);
          expect(record?.canCancel ?? false, `${viewer} ${row.id}`).toBe(expected);
          expect(record?.cancelRemovesRecordOnly ?? false).toBe(expected && status !== 'pending');
          expect((await h.feedFlags(viewer, 'trackseerr', `music:${row.id}`)).canCancel).toBe(expected);

          for (const url of [`/api/requests/music/requests/${row.id}`, `/api/requests/item/trackseerr/music:${row.id}`]) {
            const res = await h.del(viewer, url);
            expect(res.statusCode === 200, `${viewer} ${url} ${res.statusCode}`).toBe(expected);
            if (!expected) expect(res.statusCode).toBe(refused);
            music.rows.set(row.id, row);
          }
        }
      }
    },
  );

  const HANDOFFS = [
    { name: 'local', backend: null, ref: null, canStop: true },
    { name: 'shelfmark', backend: 'shelfmark', ref: '7', canStop: false },
    { name: 'shelfmark auto-queued', backend: 'shelfmark', ref: null, canStop: false },
    { name: 'ABR ASIN', backend: 'audiobookrequest', ref: 'B08G9PRS1K', canStop: true },
    { name: 'ABR manual', backend: 'audiobookrequest', ref: 'manual:m1', canStop: false },
    { name: 'removed backend', backend: 'gone', ref: 'x', canStop: false },
  ] as const;

  it.each(HANDOFFS)('books ($name): list canCancel equals DELETE success for every status, role and owner', async (handoff) => {
    const h = await setup();
    let id = 0;
    for (const status of ['pending', 'approved', 'rejected', 'available']) {
      for (const rowOwner of ['owner', 'admin'] as const) {
        id += 1;
        const row = { id, userId: h.users[rowOwner].user.id, status, backend: handoff.backend, ref: handoff.ref };
        insertBook(h, row);
        for (const viewer of VIEWERS) {
          const isAdmin = viewer === 'admin';
          const isOwner = h.users[viewer].user.id === row.userId;
          // A forwarded request the backend cannot withdraw stays locked, even while pending.
          // No recorded backend past pending may be a hand-off made before it was recorded.
          const legacy = handoff.backend === null && status !== 'pending';
          const expected =
            status !== 'available' && handoff.canStop && !legacy && (isAdmin || (isOwner && status === 'pending'));
          const refused = isAdmin || isOwner ? 403 : 404;
          const label = `${handoff.name} ${status} ${rowOwner} ${viewer}`;

          const list = await h.server.inject({
            method: 'GET',
            url: '/api/requests/books?scope=all',
            headers: h.users[viewer].headers,
          });
          const record = BookRequestsListResponseSchema.parse(list.json()).requests.find((r) => r.id === id);
          expect(record?.canCancel ?? false, label).toBe(expected);
          expect(record?.cancelRemovesRecordOnly ?? false, label).toBe(expected && status !== 'pending');
          expect(list.body).not.toContain('fulfilment');
          expect((await h.feedFlags(viewer, 'books', `book:${id}`)).canCancel, label).toBe(expected);

          for (const url of [`/api/requests/books/${id}`, `/api/requests/item/books/book:${id}`]) {
            const res = await h.del(viewer, url);
            expect(res.statusCode, `${label} ${url}`).toBe(expected ? 200 : refused);
            expect(bookExists(h, id)).toBe(!expected);
            if (expected) insertBook(h, row);
          }
        }
        h.database.prepare('DELETE FROM book_requests WHERE id = ?').run(id);
      }
    }
  });

  it('admin cancels another user pending ABR request, calling upstream exactly once', async () => {
    const h = await setup();
    insertBook(h, { id: 1, userId: h.users.owner.user.id, backend: 'audiobookrequest', ref: 'B08G9PRS1K' });
    const res = await h.del('admin', '/api/requests/item/books/book:1');
    expect(res.statusCode).toBe(200);
    expect(h.abr.deletes).toEqual(['/api/requests/B08G9PRS1K']);
    expect(bookExists(h, 1)).toBe(false);
  });

  it('answers 502 and keeps the row when AudioBookRequest refuses the delete', async () => {
    const h = await setup();
    h.abr.state.deleteStatus = 500;
    insertBook(h, { id: 1, userId: h.users.owner.user.id, backend: 'audiobookrequest', ref: 'B08G9PRS1K' });
    for (const url of ['/api/requests/books/1', '/api/requests/item/books/book:1']) {
      const res = await h.del('owner', url);
      expect(res.statusCode).toBe(502);
      expect(res.body).not.toContain('abr-key');
      expect(bookExists(h, 1)).toBe(true);
    }
    h.abr.state.deleteStatus = 404;
    expect((await h.del('owner', '/api/requests/books/1')).statusCode).toBe(200);
  });

  it('keeps the upstream request while another user still waits on the same ASIN', async () => {
    const h = await setup();
    const shared = { backend: 'audiobookrequest', ref: 'B08G9PRS1K' };
    insertBook(h, { id: 1, userId: h.users.owner.user.id, ...shared });
    insertBook(h, { id: 2, userId: h.users.other.user.id, ...shared });
    expect((await h.del('owner', '/api/requests/books/1')).statusCode).toBe(200);
    expect(h.abr.deletes).toEqual([]);
    expect((await h.del('other', '/api/requests/books/2')).statusCode).toBe(200);
    expect(h.abr.deletes).toEqual(['/api/requests/B08G9PRS1K']);
  });

  it('works with a newly registered fulfilment backend without core changes', async () => {
    const cancel = vi.fn<(ref: string) => Promise<void>>().mockResolvedValue(undefined);
    const h = await setup({
      extra: [backendDescriptor(fakeBackend(cancel))],
    });
    insertBook(h, { id: 1, userId: h.users.owner.user.id, status: 'approved', backend: 'fakebackend', ref: 'fake-1' });
    expect(await h.feedFlags('admin', 'books', 'book:1')).toEqual({ canCancel: true, cancelRemovesRecordOnly: true });
    expect((await h.del('admin', '/api/requests/item/books/book:1')).statusCode).toBe(200);
    expect(cancel).toHaveBeenCalledExactlyOnceWith('fake-1');
  });

  const member = (id: string, status: string): MusicRow => ({
    id,
    user_id: OWNER,
    item_type: 'track',
    title: id,
    artist: 'A',
    status,
    batch_id: 'b1',
  });
  const GROUP_ITEM = `music-group:${OWNER}|batch:b1`;
  const GROUP_URL = `/api/requests/item/trackseerr/${encodeURIComponent(GROUP_ITEM)}`;

  it('cancels only the cancellable members of a group', async () => {
    const music = createTrackseerrFake([member('a', 'pending'), member('b', 'completed'), member('c', 'pending')]);
    const h = await setup({ music });
    expect(await h.feedFlags('owner', 'trackseerr', GROUP_ITEM)).toEqual({ canCancel: true, cancelRemovesRecordOnly: false });
    expect((await h.del('other', GROUP_URL)).statusCode).toBe(404);
    const res = await h.del('owner', GROUP_URL);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, cancelled: 2, skipped: 1, failed: 0 });
    expect(music.deletes).toEqual(['a', 'c']);
    expect((await h.del('owner', GROUP_URL)).statusCode).toBe(403);
  });

  it('reports a partial group failure and drops the cached feed', async () => {
    const music = createTrackseerrFake([member('a', 'pending'), member('b', 'pending'), member('c', 'approved')]);
    music.failing.add('b');
    const h = await setup({ music });
    const res = await h.del('admin', GROUP_URL);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({
      error: 'Cancelled 2 of 3 requests; the rest could not be cancelled',
      code: 'partial_failure',
      cancelled: 2,
      skipped: 0,
      failed: 1,
    });
    expect(music.deletes).toEqual(['a', 'c']);
  });

  it('answers 404 for a missing request on every route and role', async () => {
    const music = createTrackseerrFake([member('a', 'pending')]);
    const h = await setup({ music });
    for (const viewer of VIEWERS) {
      for (const url of [
        '/api/requests/music/requests/gone',
        '/api/requests/item/trackseerr/music:gone',
        `/api/requests/item/trackseerr/${encodeURIComponent(`music-group:${OWNER}|batch:gone`)}`,
        '/api/requests/books/999',
        '/api/requests/item/books/book:999',
      ]) {
        expect((await h.del(viewer, url)).statusCode, `${viewer} ${url}`).toBe(404);
      }
    }
  });

  it('cancels a book while its background search is still running, and aborts it', async () => {
    let signal: AbortSignal | undefined;
    const h = await setup({
      extra: [
        backendDescriptor({
          ...fakeBackend(async () => undefined),
          cancel: undefined,
          submit: async () => ({
            ref: null,
            note: 'searching',
            finish: (s: AbortSignal) => {
              signal = s;
              return new Promise((resolve) => s.addEventListener('abort', () => resolve({})));
            },
          }),
        }),
      ],
    });
    const created = await postBook(h);
    expect(created.canCancel).toBe(true);
    expect((await h.del('owner', `/api/requests/item/books/book:${created.id}`)).statusCode).toBe(200);
    expect(signal?.aborted).toBe(true);
    expect(bookExists(h, created.id)).toBe(false);
  });

  it('keeps a book whose background hand-off failed cancellable: it was never forwarded', async () => {
    const h = await setup({
      extra: [
        backendDescriptor({
          ...fakeBackend(async () => undefined),
          cancel: undefined,
          submit: async () => ({
            ref: null,
            note: 'searching',
            finish: async () => ({ failureNote: 'failed' }),
          }),
        }),
      ],
    });
    const created = await postBook(h);
    await vi.waitFor(async () => {
      expect(await h.feedFlags('owner', 'books', `book:${created.id}`)).toEqual({
        canCancel: true,
        cancelRemovesRecordOnly: false,
      });
      expect(
        h.database.prepare('SELECT fulfilment_backend FROM book_requests WHERE id = ?').get(created.id),
      ).toEqual({ fulfilment_backend: null });
    });
    expect((await h.del('owner', `/api/requests/books/${created.id}`)).statusCode).toBe(200);
  });

  it('runs the cancelled hook of a newly registered request source', async () => {
    const onCancelled = vi.fn<(caches: DomainCacheInvalidator) => void>();
    const h = await setup({
      extra: [
        {
          ...backendDescriptor(fakeBackend(async () => undefined)),
          slug: 'fakesource',
          register: {
            requestSources: (registry) =>
              registry.register({
                id: 'fakesource',
                label: 'Fake',
                domain: 'media',
                featureIds: [],
                mediaTypes: ['movie'],
                nativeInbox: false,
                isConfigured: () => true,
                listRecent: async () => [],
                cancelRequest: async () => undefined,
                onCancelled,
              }),
          },
        },
      ],
    });
    expect((await h.del('owner', '/api/requests/item/fakesource/1')).statusCode).toBe(200);
    expect(onCancelled).toHaveBeenCalledOnce();
  });

  it('requires CSRF on the generic route for music and books', async () => {
    const h = await setup({ music: createTrackseerrFake([member('a', 'pending')]) });
    insertBook(h, { id: 1, userId: h.users.owner.user.id });
    for (const url of ['/api/requests/item/books/book:1', '/api/requests/item/trackseerr/music:a']) {
      const res = await h.server.inject({ method: 'DELETE', url, headers: { cookie: h.users.owner.headers.cookie } });
      expect(res.statusCode).toBe(403);
    }
    expect(bookExists(h, 1)).toBe(true);
  });

  async function listedMusic(h: Harness, viewer: Viewer) {
    const res = await h.server.inject({
      method: 'GET',
      url: '/api/requests/music/requests?scope=all',
      headers: h.users[viewer].headers,
    });
    return MusicRequestsListResponseSchema.parse(res.json()).requests;
  }

  const musicRow = (id: string, userId: string, status: string): MusicRow => ({
    id,
    user_id: userId,
    item_type: 'album',
    title: id,
    artist: 'A',
    status,
  });

  it('lets a Home Lobby admin who is also a TrackSeerr admin cancel another user processing request', async () => {
    const music = createTrackseerrFake([musicRow('theirs', OWNER, 'processing')]);
    const h = await setup({ music });
    expect((await listedMusic(h, 'admin'))[0]?.canCancel).toBe(true);
    expect((await h.feedFlags('admin', 'trackseerr', 'music:theirs')).canCancel).toBe(true);
    expect((await h.del('admin', '/api/requests/item/trackseerr/music:theirs')).statusCode).toBe(200);
    expect(music.deletes).toEqual(['theirs']);
    // The admin status is cached per user, not asked for on every call.
    expect(music.profile.calls).toBe(1);
  });

  it.each([
    { name: 'TrackSeerr says not an admin', status: 200 },
    { name: 'the admin lookup fails', status: 500 },
  ])('treats a Home Lobby admin as a requester when $name', async ({ status }) => {
    const music = createTrackseerrFake([
      musicRow('theirs', OWNER, 'processing'),
      musicRow('mine', ADMIN, 'processing'),
      musicRow('mine-new', ADMIN, 'pending'),
    ]);
    if (status === 200) music.admins.clear();
    music.profile.status = status;
    const h = await setup({ music });
    const listed = await listedMusic(h, 'admin');
    expect(listed.filter((r) => r.canCancel).map((r) => r.id)).toEqual(['mine-new']);
    for (const [id, expected] of [['theirs', 404], ['mine', 403], ['mine-new', 200]] as const) {
      expect((await h.feedFlags('admin', 'trackseerr', `music:${id}`)).canCancel).toBe(expected === 200);
      for (const url of [`/api/requests/music/requests/${id}`, `/api/requests/item/trackseerr/music:${id}`]) {
        if (expected === 200 && url.includes('/item/')) continue;
        expect((await h.del('admin', url)).statusCode, url).toBe(expected);
      }
    }
  });

  it('does not give a Home Lobby user extra rights because TrackSeerr calls them an admin', async () => {
    const music = createTrackseerrFake([
      musicRow('theirs', OTHER, 'processing'),
      musicRow('mine', OWNER, 'processing'),
    ]);
    music.admins.add(OWNER);
    const h = await setup({ music });
    expect((await h.del('owner', '/api/requests/music/requests/theirs')).statusCode).toBe(404);
    expect((await h.del('owner', '/api/requests/music/requests/mine')).statusCode).toBe(403);
    expect(music.deletes).toEqual([]);
  });

  it('gives a recently requested album card the catalogue id, keeping the request id in its item id', async () => {
    const music = createTrackseerrFake([
      { ...musicRow('req-1', OWNER, 'pending'), foreign_id: 'mbid-album-1' },
      musicRow('req-2', OWNER, 'pending'),
    ]);
    const h = await setup({ music });
    const externalIdOf = async (id: string) => {
      const res = await h.server.inject({
        method: 'GET',
        url: `/api/requests/item/trackseerr/${id}`,
        headers: h.users.owner.headers,
      });
      const item = RecentRequestItemSchema.parse(res.json());
      expect(item.id).toBe(id);
      return item.externalId;
    };
    expect(await externalIdOf('music:req-1')).toBe('mbid-album-1');
    expect(await externalIdOf('music:req-2')).toBe('req-2');
  });

  const ASIN = 'B08G9PRS1K';

  async function postAudiobook(h: Harness, viewer: Viewer) {
    const res = await h.server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: h.users[viewer].headers,
      payload: { kind: 'audiobook', title: 'New Audiobook', authors: ['A'], externalId: ASIN },
    });
    expect(res.statusCode, res.body).toBe(201);
    return BookRequestRecordSchema.parse((res.json() as { request: unknown }).request);
  }

  it('deletes upstream only for a request Home Lobby created in AudioBookRequest', async () => {
    const h = await setup();
    const created = await postAudiobook(h, 'owner');
    expect((await h.del('owner', `/api/requests/books/${created.id}`)).statusCode).toBe(200);
    expect(h.abr.deletes).toEqual([`/api/requests/${ASIN}`]);
  });

  it('leaves a request made directly in AudioBookRequest alone, removing only the local row', async () => {
    const h = await setup();
    h.abr.held.add(ASIN);
    const first = await postAudiobook(h, 'owner');
    const second = await postAudiobook(h, 'other');
    expect(first.canCancel).toBe(true);
    for (const [viewer, id] of [['owner', first.id], ['other', second.id]] as const) {
      expect((await h.del(viewer, `/api/requests/books/${id}`)).statusCode).toBe(200);
      expect(bookExists(h, id)).toBe(false);
    }
    expect(h.abr.deletes).toEqual([]);
  });

  it('still reports a request made directly in AudioBookRequest as fulfilled', async () => {
    const h = await setup();
    h.abr.held.add(ASIN);
    const created = await postAudiobook(h, 'owner');
    const { ref } = h.database
      .prepare('SELECT fulfilment_ref AS ref FROM book_requests WHERE id = ?')
      .get(created.id) as { ref: string };
    h.abr.fulfilled.add(ASIN);
    const backend = createAudiobookRequestBackend(
      createAudiobookRequestClient({ baseUrl: 'http://192.168.1.20:8000', apiKey: 'k', fetchImpl: h.abr.fetchImpl }),
    );
    expect((await backend.listFulfilled?.({ log: { warn: () => undefined } }))?.has(ref)).toBe(true);
  });

  it('shares one upstream request Home Lobby created and deletes it with the last holder', async () => {
    const h = await setup();
    const first = await postAudiobook(h, 'owner');
    const second = await postAudiobook(h, 'other');
    expect((await h.del('owner', `/api/requests/books/${first.id}`)).statusCode).toBe(200);
    expect(h.abr.deletes).toEqual([]);
    expect((await h.del('other', `/api/requests/books/${second.id}`)).statusCode).toBe(200);
    expect(h.abr.deletes).toEqual([`/api/requests/${ASIN}`]);
  });

  it('requests again when the same ASIN arrives while its upstream request is being cancelled', async () => {
    const h = await setup();
    const first = await postAudiobook(h, 'owner');
    let release = (): void => undefined;
    h.abr.state.holdDelete = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cancel = h.del('owner', `/api/requests/books/${first.id}`).then((res) => res);
    await vi.waitFor(() => expect(h.abr.deletes).toHaveLength(1));
    const posted = postAudiobook(h, 'other');
    await vi.waitFor(() => expect(h.abr.state.posts).toBe(2));
    release();
    expect((await cancel).statusCode).toBe(200);
    const second = await posted;
    expect(h.abr.held.has(ASIN)).toBe(true);
    h.abr.state.holdDelete = null;
    // The new row owns the request it recreated, so cancelling it withdraws it.
    expect((await h.del('other', `/api/requests/books/${second.id}`)).statusCode).toBe(200);
    expect(h.abr.held.has(ASIN)).toBe(false);
  });

  it('answers 409 changed and keeps the row when it moves on during the upstream cancel', async () => {
    let onCancel = (): void => undefined;
    const h = await setup({ extra: [backendDescriptor(fakeBackend(async () => onCancel()))] });
    insertBook(h, { id: 1, userId: h.users.owner.user.id, backend: 'fakebackend', ref: 'fake-1' });
    onCancel = () => {
      h.database.prepare("UPDATE book_requests SET status = 'available' WHERE id = 1").run();
    };
    for (const url of ['/api/requests/books/1', '/api/requests/item/books/book:1']) {
      const res = await h.del('owner', url);
      expect(res.statusCode, res.body).toBe(409);
      expect(res.body).toContain('changed');
      expect(bookExists(h, 1)).toBe(true);
      h.database.prepare("UPDATE book_requests SET status = 'pending' WHERE id = 1").run();
    }
  });

  it.each([
    { configured: true, status: 403 },
    { configured: false, status: 200 },
  ])('approved row with no recorded backend, book backend configured: $configured', async (c) => {
    const h = await setup({ bookBackends: c.configured });
    insertBook(h, { id: 1, userId: h.users.owner.user.id, status: 'approved' });
    expect((await h.feedFlags('admin', 'books', 'book:1')).canCancel).toBe(!c.configured);
    expect((await h.del('admin', '/api/requests/books/1')).statusCode).toBe(c.status);
  });
});
