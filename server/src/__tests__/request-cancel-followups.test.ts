import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  CreateMediaRequestResponseSchema,
  CreateMusicRequestResponseSchema,
  type AuthUser,
  type MusicRequestRecord,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import type { OmbiClient } from '../providers/ombi.js';
import { createSeerrRequests } from '../providers/seerr/requests.js';
import type { SeerrTransport } from '../providers/seerr/transport.js';
import type { MusicRequestProvider } from '../providers/index.js';
import { createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createOmbiMediaBackend } from '../services/mediaBackends/sources/ombi.js';
import { createTrackseerrRequestSource } from '../services/requests/sources/trackseerr.js';
import { RequestCancelRefusal } from '../services/requests/types.js';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const user = (role: 'user' | 'admin'): AuthUser =>
  ({ id: 1, plexUserId: '9001', username: 'alice', email: null, thumb: null, role }) as AuthUser;

describe('request cancel follow-ups', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
    vi.unstubAllGlobals();
  });

  async function serve(env: Record<string, string>, fetchImpl: typeof fetch, role: 'user' | 'admin') {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
    const database = openDatabase(':memory:');
    db = database;
    vi.stubGlobal('fetch', fetchImpl);
    const account = upsertUser(database, {
      plexUserId: '9001',
      username: 'alice',
      email: null,
      thumb: null,
      role,
    });
    const session = createSession(database, { userId: account.id, ttlDays: 7 }, config.sessionSecret);
    const server = await buildApp({
      config,
      db: database,
      logger: false,
      startBackgroundWorkers: false,
      ...(env['TRACKSEERR_URL']
        ? { trackseerr: createTrackseerrClient({ config, fetchImpl }) }
        : {}),
    });
    app = server;
    const headers = {
      cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      [CSRF_HEADER_NAME]: session.csrfToken,
    };
    return (url: string, payload: Record<string, unknown>) =>
      server.inject({ method: 'POST', url, headers, payload });
  }

  const CASES = [
    { name: 'pending', role: 'user', approved: false, canCancel: true, recordOnly: false },
    { name: 'auto-approved', role: 'user', approved: true, canCancel: false, recordOnly: false },
    { name: 'auto-approved', role: 'admin', approved: true, canCancel: true, recordOnly: true },
  ] as const;

  it.each(CASES)('Seerr create ($name, $role) returns the stamped cancel flags', async (c) => {
    const post = await serve(
      { SEERR_URL: 'http://192.168.1.10:5055', SEERR_API_KEY: 'k' },
      async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 9, plexId: 9001, plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/request' && init?.method === 'POST') {
          // A partly available title must not lock a request still waiting for approval.
          return json({ id: 5, status: c.approved ? 2 : 1, is4k: false, media: { status: 4 } }, 201);
        }
        return json({ message: 'Not found' }, 404);
      },
      c.role,
    );
    const res = await post('/api/requests/media', { mediaType: 'tv', mediaId: 7 });
    expect(res.statusCode, res.body).toBe(201);
    expect(CreateMediaRequestResponseSchema.parse(res.json())).toMatchObject({
      requestId: 5,
      canCancel: c.canCancel,
      cancelRemovesRecordOnly: c.recordOnly,
    });
  });

  it.each(CASES)('Ombi create ($name, $role) re-reads the request for its cancel flags', async (c) => {
    const post = await serve(
      { OMBI_URL: 'http://192.168.1.30:3579', OMBI_API_KEY: 'k' },
      async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        if (url.pathname === '/api/v1/Identity/Users') {
          return json([{ id: 'u-alice', userName: 'alice', userType: 2, providerUserId: '9001', claims: [] }]);
        }
        if (url.pathname === '/api/v1/Request/movie' && method === 'POST') {
          return json({ result: true, requestId: 4 });
        }
        if (url.pathname === '/api/v1/Request/movie') {
          return json([
            {
              id: 4,
              theMovieDbId: 7,
              title: 'T',
              approved: c.approved,
              available: false,
              requestedUser: { id: 'u-alice', userName: 'alice' },
            },
          ]);
        }
        return json([]);
      },
      c.role,
    );
    const res = await post('/api/requests/media', { mediaType: 'movie', mediaId: 7 });
    expect(res.statusCode, res.body).toBe(201);
    expect(CreateMediaRequestResponseSchema.parse(res.json())).toMatchObject({
      requestId: 8,
      canCancel: c.canCancel,
      cancelRemovesRecordOnly: c.recordOnly,
    });
  });

  it.each(CASES)('TrackSeerr create ($name, $role) returns the stamped cancel flags', async (c) => {
    const post = await serve(
      { TRACKSEERR_URL: 'http://192.168.1.10:5250', TRACKSEERR_API_KEY: 'k' },
      async (input) =>
        new URL(String(input)).pathname === '/api/users/me'
          ? json({ is_admin: c.role === 'admin' })
          : json({ id: 'r1', status: c.approved ? 'approved' : 'pending' }, 201),
      c.role,
    );
    const res = await post('/api/requests/music', { itemType: 'album', title: 'T', artist: 'A' });
    expect(res.statusCode, res.body).toBe(201);
    expect(CreateMusicRequestResponseSchema.parse(res.json())).toMatchObject({
      canCancel: c.canCancel,
      cancelRemovesRecordOnly: c.recordOnly,
    });
  });

  const member = (id: string, canCancel: boolean): MusicRequestRecord => ({
    id,
    userId: '9001',
    requestedByViewer: true,
    itemType: 'track',
    title: id,
    artist: 'A',
    album: null,
    coverUrl: null,
    status: canCancel ? 'pending' : 'processing',
    currentQuality: null,
    statusMessage: null,
    canCancel,
    cancelRemovesRecordOnly: false,
    createdAt: '',
    group: { id: 'batch:b1', kind: 'batch', label: null },
  });

  function groupSource(failing: ReadonlySet<string>) {
    db = openDatabase(':memory:');
    const trackseerr = {
      isConfigured: true,
      listRequests: async () => ({
        requests: [member('a', true), member('b', true), member('c', false)],
      }),
      deleteRequest: async (_user: AuthUser, id: string) => {
        if (failing.has(id)) throw new Error(`boom ${id} token=hunter2`);
        return { ok: true as const };
      },
    } as unknown as MusicRequestProvider;
    return createTrackseerrRequestSource({ trackseerr, db });
  }

  it.each([
    { failing: ['b'], cancelled: 1, failed: 1 },
    { failing: ['a', 'b'], cancelled: 0, failed: 2 },
  ])('logs every failed group member and counts them ($failed failed)', async (c) => {
    const warn = vi.fn<(obj: object, msg: string) => void>();
    const source = groupSource(new Set(c.failing));
    const error = await source
      .cancelRequest?.({ viewer: user('user'), itemId: 'music-group:9001|batch:b1', log: { warn } })
      .then(
        () => undefined,
        (err: unknown) => err,
      );
    expect(error).toBeInstanceOf(RequestCancelRefusal);
    expect(error).toMatchObject({
      status: 502,
      code: 'partial_failure',
      summary: { cancelled: c.cancelled, skipped: 1, failed: c.failed },
    });
    expect(warn).toHaveBeenCalledTimes(c.failing.length);
    for (const id of c.failing) {
      expect(JSON.stringify(warn.mock.calls)).toContain(`boom ${id}`);
    }
    expect(JSON.stringify(warn.mock.calls)).not.toContain('hunter2');
  });

  it('logs a failed Ombi viewer lookup in the admin request list', async () => {
    const warn = vi.fn<(obj: object, msg: string) => void>();
    const ombi = {
      isConfigured: true,
      listRequests: async () => [],
      lookupUser: async () => {
        throw new Error('down apikey=hunter2');
      },
    } as unknown as OmbiClient;
    await createOmbiMediaBackend(ombi, { logger: { warn } }).listRequests(user('admin'), {
      allUsers: true,
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).toContain('down');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('hunter2');
  });

  it('logs a failed Seerr viewer lookup in the admin request list', async () => {
    const logWarn = vi.fn<(obj: object, msg: string) => void>();
    const ctx = {
      isConfigured: true,
      trimmedUrl: '',
      logWarn,
      requestJson: async () => ({ results: [] }),
    } as unknown as SeerrTransport;
    const requests = createSeerrRequests(ctx, {
      resolveSeerrUserId: async () => {
        throw new Error('down apikey=hunter2');
      },
      fetchMediaDetail: async () => null,
      getMediaInfo: async () => null,
    });
    await requests.listRequests(user('admin'), { allUsers: true });
    expect(logWarn).toHaveBeenCalledOnce();
    expect(JSON.stringify(logWarn.mock.calls)).toContain('down');
    expect(JSON.stringify(logWarn.mock.calls)).not.toContain('hunter2');
  });
});
