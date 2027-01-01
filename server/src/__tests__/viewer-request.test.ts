import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookDetailResponseSchema,
  MusicDetailResponseSchema,
  SeerrMediaDetailSchema,
  type ViewerRequest,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import { createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { findViewerRequest } from '../services/requests/viewerRequest.js';
import { createRequestSourceRegistry } from '../services/requests/registry.js';
import type { RequestSource } from '../services/requests/types.js';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ADMIN = '10001';
const OWNER = '55501';
const OTHER = '55502';
type Viewer = 'admin' | 'owner' | 'other';
const VIEWERS: readonly Viewer[] = ['admin', 'owner', 'other'];
const SEERR_ENV = { SEERR_URL: 'http://192.168.1.10:5055', SEERR_API_KEY: 'k' };
const SEERR_IDS: Record<string, number> = { [ADMIN]: 1, [OWNER]: 2, [OTHER]: 3 };

let db: Database.Database | undefined;
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  db?.close();
  db = undefined;
  vi.unstubAllGlobals();
});

async function setup(
  env: Record<string, string>,
  fetchImpl: typeof fetch,
  extra: readonly IntegrationDescriptor[] = [],
) {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
  const database = openDatabase(':memory:');
  db = database;
  vi.stubGlobal('fetch', fetchImpl);
  const server = await buildApp({
    config,
    db: database,
    logger: false,
    startBackgroundWorkers: false,
    integrations: createIntegrationRegistry([...createDefaultIntegrationRegistry().list(), ...extra]),
    ...(env['TRACKSEERR_URL']
      ? { trackseerr: createTrackseerrClient({ config, fetchImpl }) }
      : {}),
  });
  app = server;
  const signIn = (plexUserId: string, role: 'user' | 'admin') => {
    const user = upsertUser(database, {
      plexUserId,
      username: `u${plexUserId}`,
      email: null,
      thumb: null,
      role,
    });
    const session = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    return {
      user,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
        [CSRF_HEADER_NAME]: session.csrfToken,
      },
    };
  };
  const users = {
    admin: signIn(ADMIN, 'admin'),
    owner: signIn(OWNER, 'user'),
    other: signIn(OTHER, 'user'),
  };
  const get = (viewer: Viewer, url: string) =>
    server.inject({ method: 'GET', url, headers: users[viewer].headers });
  const del = (viewer: Viewer, ref: ViewerRequest) =>
    server.inject({
      method: 'DELETE',
      url: `/api/requests/item/${ref.sourceId}/${ref.id}`,
      headers: users[viewer].headers,
    });
  return { database, users, get, del };
}

interface SeerrRow {
  id: number;
  status: number;
  is4k: boolean;
  owner: string;
}

function seerrFake() {
  const state = {
    rows: [] as SeerrRow[],
    mediaStatus: 3,
    status4k: 1,
    usersDown: false,
    detailReads: 0,
  };
  const raw = (r: SeerrRow) => ({
    id: r.id,
    status: r.status,
    is4k: r.is4k,
    createdAt: `2026-01-0${r.id}T00:00:00.000Z`,
    requestedBy: { id: SEERR_IDS[r.owner], plexId: Number(r.owner) },
  });
  const media = () => ({ status: state.mediaStatus, status4k: state.status4k });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v1/user') {
      if (state.usersDown) return json({ message: 'boom' }, 500);
      return json({
        results: Object.entries(SEERR_IDS).map(([plexId, id]) => ({ id, plexId: Number(plexId) })),
      });
    }
    if (url.pathname === '/api/v1/movie/7') {
      state.detailReads += 1;
      return json({ id: 7, title: 'T', mediaInfo: { ...media(), requests: state.rows.map(raw) } });
    }
    const one = /^\/api\/v1\/request\/(\d+)$/.exec(url.pathname);
    if (one) {
      const row = state.rows.find((r) => r.id === Number(one[1]));
      if (!row) return json({ message: 'Not found' }, 404);
      return init?.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : json({ ...raw(row), media: media() });
    }
    return json({ results: [] });
  };
  return { state, fetchImpl };
}

async function seerrDetail(h: Awaited<ReturnType<typeof setup>>, viewer: Viewer) {
  const res = await h.get(viewer, '/api/requests/media/detail/movie/7');
  expect(res.statusCode, res.body).toBe(200);
  return SeerrMediaDetailSchema.parse(res.json()).viewerRequest;
}

describe('viewerRequest on Seerr title detail', () => {
  it('surfaces only the own open request, with canCancel equal to DELETE success', async () => {
    const seerr = seerrFake();
    const h = await setup(SEERR_ENV, seerr.fetchImpl);
    // Request status 1 pending, 2 approved, 3 declined, 4 failed, 5 completed.
    for (const is4k of [false, true]) {
      for (const status of [1, 2, 3, 4, 5]) {
        for (const mediaStatus of [3, 5]) {
          for (const owner of [OWNER, ADMIN]) {
            seerr.state.rows = [{ id: 4, status, is4k, owner }];
            seerr.state.mediaStatus = is4k ? 1 : mediaStatus;
            seerr.state.status4k = is4k ? mediaStatus : 1;
            for (const viewer of VIEWERS) {
              const label = `${viewer} owner=${owner} s=${status} m=${mediaStatus} 4k=${is4k}`;
              const found = await seerrDetail(h, viewer);
              const own = h.users[viewer].user.plexUserId === owner;
              const open = status !== 3 && status !== 5 && !(status === 2 && mediaStatus === 5);
              expect(found !== null, label).toBe(own && open);
              if (!found) continue;
              expect(found).toMatchObject({ id: 'seerr:4', sourceId: 'seerr', requestedByViewer: true });
              expect(found.canCancel, label).toBe(viewer === 'admin' || status === 1);
              const res = await h.del(viewer, found);
              expect(res.statusCode === 200, `${label} ${res.body}`).toBe(found.canCancel);
            }
          }
        }
      }
    }
  });

  it('reads the title once, and prefers the request the viewer can cancel', async () => {
    const seerr = seerrFake();
    seerr.state.rows = [
      { id: 3, status: 1, is4k: false, owner: OWNER },
      { id: 4, status: 2, is4k: true, owner: OWNER },
    ];
    const h = await setup(SEERR_ENV, seerr.fetchImpl);
    expect(await seerrDetail(h, 'owner')).toMatchObject({ id: 'seerr:3', canCancel: true });
    expect(seerr.state.detailReads).toBe(1);
  });

  it('is null without requests or when the viewer lookup fails, and the detail still loads', async () => {
    const seerr = seerrFake();
    const h = await setup(SEERR_ENV, seerr.fetchImpl);
    expect(await seerrDetail(h, 'owner')).toBeNull();
    seerr.state.usersDown = true;
    seerr.state.rows = [{ id: 4, status: 1, is4k: false, owner: OTHER }];
    expect(await seerrDetail(h, 'owner')).toBeNull();
  });
});

describe('viewerRequest with Ombi as the media backend', () => {
  function ombiFake() {
    const state = { owner: 'u-owner', approved: false, listDown: false };
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v1/Identity/Users') {
        return json([
          { id: 'u-owner', userName: 'owner', userType: 2, providerUserId: OWNER, claims: [] },
          { id: 'u-other', userName: 'other', userType: 2, providerUserId: OTHER, claims: [] },
        ]);
      }
      if (url.pathname === '/api/v2/Search/movie/7') return json({ id: 7, title: 'T' });
      if (url.pathname.startsWith('/api/v1/Request/movie')) {
        if (init?.method === 'DELETE') return json({ result: true });
        if (state.listDown) return json({}, 500);
        return json([
          {
            id: 4,
            theMovieDbId: 7,
            title: 'T',
            approved: state.approved,
            available: false,
            requestedUser: { id: state.owner, userName: state.owner.slice(2) },
          },
        ]);
      }
      return json([]);
    };
    return { state, fetchImpl };
  }

  it('stamps the own request like DELETE decides it and hides everyone else', async () => {
    const ombi = ombiFake();
    const h = await setup({ OMBI_URL: 'http://192.168.1.30:3579', OMBI_API_KEY: 'k' }, ombi.fetchImpl);
    const detail = async (viewer: Viewer) => {
      const res = await h.get(viewer, '/api/requests/media/detail/movie/7');
      expect(res.statusCode, res.body).toBe(200);
      return SeerrMediaDetailSchema.parse(res.json()).viewerRequest;
    };
    for (const approved of [false, true]) {
      ombi.state.approved = approved;
      const found = await detail('owner');
      expect(found).toMatchObject({ id: 'ombi:8', sourceId: 'ombi', canCancel: !approved });
      if (!found) throw new Error('expected a request');
      expect((await h.del('owner', found)).statusCode === 200).toBe(found.canCancel);
      expect(await detail('other')).toBeNull();
    }
    ombi.state.listDown = true;
    expect(await detail('owner')).toBeNull();
  });
});

describe('viewerRequest on music detail', () => {
  function trackseerrFake() {
    const state = { rows: [] as Array<Record<string, string>>, listDown: false, lists: 0 };
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const caller = (init?.headers as Record<string, string>)['X-Api-User'] ?? '';
      if (url.pathname === '/api/users/me') return json({ is_admin: caller === ADMIN });
      if (url.pathname === '/api/discovery/album/alb1') return json({ id: 'alb1', title: 'T' });
      if (url.pathname === '/api/requests') {
        state.lists += 1;
        return state.listDown ? json({ detail: 'boom' }, 500) : json({ requests: state.rows });
      }
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return json({ detail: 'not found' }, 404);
    };
    return { state, fetchImpl };
  }

  it('matches the catalogue id and owner, with canCancel equal to DELETE success', async () => {
    const music = trackseerrFake();
    const h = await setup(
      { TRACKSEERR_URL: 'http://192.168.1.10:5250', TRACKSEERR_API_KEY: 'k' },
      music.fetchImpl,
    );
    const detail = async (viewer: Viewer) => {
      const res = await h.get(viewer, '/api/requests/music/detail/album/alb1');
      expect(res.statusCode, res.body).toBe(200);
      return MusicDetailResponseSchema.parse(res.json()).viewerRequest;
    };
    expect(await detail('owner')).toBeNull();
    for (const status of ['pending', 'approved', 'downloading', 'failed', 'declined', 'completed']) {
      for (const owner of [OWNER, ADMIN]) {
        music.state.rows = [
          { id: 'r1', user_id: owner, item_type: 'album', title: 'T', status, foreign_id: 'alb1' },
          { id: 'r2', user_id: owner, item_type: 'album', title: 'U', status, foreign_id: 'alb2' },
        ];
        for (const viewer of VIEWERS) {
          const label = `${viewer} ${owner} ${status}`;
          const found = await detail(viewer);
          const own = h.users[viewer].user.plexUserId === owner;
          const open = status !== 'declined' && status !== 'completed';
          expect(found !== null, label).toBe(own && open);
          if (!found) continue;
          expect(found).toMatchObject({ id: 'music:r1', sourceId: 'trackseerr' });
          const res = await h.del(viewer, found);
          expect(res.statusCode === 200, `${label} ${res.body}`).toBe(found.canCancel);
        }
      }
    }
    music.state.listDown = true;
    expect(await detail('owner')).toBeNull();
  });
});

describe('viewerRequest on book detail', () => {
  function insert(
    database: Database.Database,
    row: { id: number; userId: number; kind: string; externalId: string; status: string },
  ): void {
    database
      .prepare(
        `INSERT OR REPLACE INTO book_requests (id, user_id, kind, external_id, title, authors, status, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'T', '["A"]', ?, '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run(row.id, row.userId, row.kind, row.externalId, row.status);
  }

  const url = (externalId: string, kind: string) =>
    `/api/requests/books/detail?externalId=${encodeURIComponent(externalId)}&kind=${kind}`;

  it('matches external id, kind and owner, with canCancel equal to DELETE success', async () => {
    const h = await setup({}, async () => json({}));
    const detail = async (viewer: Viewer, kind = 'ebook') => {
      const res = await h.get(viewer, url('OL1W', kind));
      expect(res.statusCode, res.body).toBe(200);
      return BookDetailResponseSchema.parse(res.json()).viewerRequest;
    };
    expect(await detail('owner')).toBeNull();
    for (const status of ['pending', 'approved', 'rejected', 'available']) {
      for (const owner of ['owner', 'admin'] as const) {
        for (const viewer of VIEWERS) {
          const userId = h.users[owner].user.id;
          insert(h.database, { id: 1, userId, kind: 'ebook', externalId: 'shelfmark:OL1W', status });
          const found = await detail(viewer);
          const label = `${viewer} ${owner} ${status}`;
          const open = status === 'pending' || status === 'approved';
          expect(found !== null, label).toBe(viewer === owner && open);
          expect(await detail(viewer, 'audiobook'), label).toBeNull();
          if (!found) continue;
          expect(found).toMatchObject({ id: 'book:1', sourceId: 'books' });
          const res = await h.del(viewer, found);
          expect(res.statusCode === 200, `${label} ${res.body}`).toBe(found.canCancel);
        }
      }
    }
  });

  function insertNamed(
    database: Database.Database,
    userId: number,
    title: string,
    authors: readonly string[] = ['J. R. R. Tolkien'],
  ): void {
    database
      .prepare(
        `INSERT INTO book_requests (id, user_id, kind, external_id, title, authors, status, note, created_at, updated_at)
         VALUES (1, ?, 'ebook', 'hc:1', ?, ?, 'pending', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run(userId, title, JSON.stringify(authors));
  }

  async function byName(
    h: Awaited<ReturnType<typeof setup>>,
    query: Record<string, string>,
  ): Promise<ViewerRequest | null> {
    const params = new URLSearchParams({ kind: 'ebook', ...query });
    const res = await h.get('owner', `/api/requests/books/detail?${params.toString()}`);
    expect(res.statusCode, res.body).toBe(200);
    return BookDetailResponseSchema.parse(res.json()).viewerRequest;
  }

  it('books detail matches by title and author when no externalId', async () => {
    const h = await setup({}, async () => json({}));
    insertNamed(h.database, h.users.owner.user.id, 'The Hobbit');
    for (const author of ['J. R. R. Tolkien', 'Tolkien, J. R. R.']) {
      expect(await byName(h, { title: 'The Hobbit', author }), author).toMatchObject({
        id: 'book:1',
        sourceId: 'books',
      });
    }
    expect(await byName(h, { title: 'The Hobbit' })).toMatchObject({ id: 'book:1' });
    expect(await byName(h, { title: 'The Hobbit', kind: 'audiobook' })).toBeNull();
    expect(await byName(h, { title: 'The Silmarillion' })).toBeNull();
    // A wrong catalogue id still falls back to the name.
    expect(await byName(h, { externalId: 'OL9W', title: 'The Hobbit' })).toMatchObject({
      id: 'book:1',
    });
  });

  it('title match ignores subtitle/case', async () => {
    const h = await setup({}, async () => json({}));
    insertNamed(h.database, h.users.owner.user.id, 'The Hobbit: or There and Back Again');
    const author = 'J. R. R. Tolkien';
    expect(await byName(h, { title: 'the hobbit', author })).toMatchObject({ id: 'book:1' });
    // Without the same author a bare main title is not enough, and another subtitle is another book.
    expect(await byName(h, { title: 'the hobbit' })).toBeNull();
    expect(await byName(h, { title: 'the hobbit', author: 'Someone Else' })).toBeNull();
    expect(await byName(h, { title: 'The Hobbit: The Desolation of Smaug', author })).toBeNull();
  });

  it('different author does not match', async () => {
    const h = await setup({}, async () => json({}));
    insertNamed(h.database, h.users.owner.user.id, 'The Hobbit');
    expect(await byName(h, { title: 'The Hobbit', author: 'Someone Else' })).toBeNull();
  });

  it("other user's request does not match by title", async () => {
    const h = await setup({}, async () => json({}));
    insertNamed(h.database, h.users.other.user.id, 'The Hobbit');
    expect(await byName(h, { title: 'The Hobbit', author: 'J. R. R. Tolkien' })).toBeNull();
  });

  it('a title that normalizes to nothing matches no other such title', async () => {
    const h = await setup({}, async () => json({}));
    insertNamed(h.database, h.users.owner.user.id, 'Война и мир');
    expect(await byName(h, { title: 'Идиот' })).toBeNull();
  });

  it('neither externalId nor title is a 400', async () => {
    const h = await setup({}, async () => json({}));
    for (const query of ['kind=ebook', 'kind=ebook&author=Tolkien']) {
      expect((await h.get('owner', `/api/requests/books/detail?${query}`)).statusCode).toBe(400);
    }
  });

  it('is null when the lookup fails and rejects a bad query', async () => {
    const h = await setup({}, async () => json({}));
    expect((await h.get('owner', url('OL1W', 'vinyl'))).statusCode).toBe(400);
    h.database.exec('DROP TABLE book_requests');
    const res = await h.get('owner', url('OL1W', 'ebook'));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ viewerRequest: null });
  });
});

describe('viewerRequest capability', () => {
  function fakeSource(cancelled: string[]): RequestSource {
    return {
      id: 'fakeflix',
      label: 'Fakeflix',
      domain: 'books',
      featureIds: [],
      mediaTypes: ['book'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async () => [],
      findViewerRequest: async ({ target }) => ({
        id: `fake:${target.externalIds[0] ?? ''}`,
        status: 'pending',
        canCancel: true,
        cancelRemovesRecordOnly: false,
        requestedByViewer: true,
      }),
      cancelRequest: async ({ itemId }) => {
        cancelled.push(itemId);
      },
    };
  }

  it('serves a second registered integration end to end', async () => {
    const cancelled: string[] = [];
    const h = await setup({}, async () => json({}), [
      {
        slug: 'fakeflix',
        name: 'Fakeflix',
        description: 'test source',
        categories: ['utilities'],
        icon: 'sparkles',
        envKeys: [],
        capabilities: [],
        register: { requestSources: (registry) => registry.register(fakeSource(cancelled)) },
        create: () => ({}),
      },
    ]);
    const res = await h.get('owner', '/api/requests/books/detail?externalId=x1&kind=ebook');
    const found = BookDetailResponseSchema.parse(res.json()).viewerRequest;
    expect(found).toMatchObject({ sourceId: 'fakeflix', id: 'fake:x1', canCancel: true });
    if (!found) throw new Error('expected a request');
    expect((await h.del('owner', found)).statusCode).toBe(200);
    expect(cancelled).toEqual(['fake:x1']);
  });

  it('logs a failing source redacted and moves on to the next', async () => {
    const registry = createRequestSourceRegistry();
    registry.register({
      ...fakeSource([]),
      id: 'broken',
      findViewerRequest: async () => {
        throw new Error('down apikey=hunter2');
      },
    });
    registry.register(fakeSource([]));
    const warn = vi.fn<(obj: object, msg: string) => void>();
    const found = await findViewerRequest(registry, {
      domain: 'books',
      viewer: {
        id: 1,
        plexUserId: OWNER,
        username: 'a',
        email: null,
        thumb: null,
        role: 'user',
      } as Parameters<typeof findViewerRequest>[1]['viewer'],
      target: { mediaType: 'book', externalIds: ['x'] },
      log: { warn },
    });
    expect(found?.sourceId).toBe('fakeflix');
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).toContain('down');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('hunter2');
  });
});
