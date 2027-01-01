import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  ActivityFeedResponseSchema,
  type ActivityFeedResponse,
  type AuthUser,
  type WatchHistoryResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createBookRequest } from '../db/bookRequests.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createSeerrClient,
  createTautulliClient,
  type MediaRequestProvider,
  type MusicRequestProvider,
} from '../providers/index.js';
import type { OmbiClient } from '../providers/ombi.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { BookReconciler } from '../services/bookReconcile.js';
import type { BookCancellation } from '../services/requests/bookCancel.js';
import { createBooksRequestSource } from '../services/requests/sources/books.js';
import { createOmbiRequestSource } from '../services/requests/sources/ombi.js';
import { createRequestSourceRegistry } from '../services/requests/registry.js';
import { createSeerrRequestSource } from '../services/requests/sources/seerr.js';
import { createTrackseerrRequestSource } from '../services/requests/sources/trackseerr.js';
import {
  type RequestSource,
  type SourceRecentRequestItem,
} from '../services/requests/types.js';
import { createPersonalStatsSourceRegistry } from '../services/stats/index.js';

const SECRET = 'activity-exact-counts-secret-0123456789abcdef';
const config = loadConfig({
  NODE_ENV: 'test',
  COOKIE_SECURE: 'false',
  SESSION_SECRET: SECRET,
  SEERR_URL: 'http://192.168.1.30:5055',
  SEERR_API_KEY: 'seerr-test-key',
  TAUTULLI_URL: 'http://192.168.1.20:8181',
  TAUTULLI_API_KEY: 'tautulli-test-key',
});
const log = { warn: () => undefined };

let app: FastifyInstance | undefined;
let db: Database.Database;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('network access is not allowed in tests');
    }),
  );
  db = openDatabase(':memory:');
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  db.close();
  vi.unstubAllGlobals();
});

function addUser(name: string, role: 'user' | 'admin' = 'user'): AuthUser {
  return upsertUser(db, {
    plexUserId: `plex-${name}`,
    username: name,
    email: `${name}@example.com`,
    thumb: null,
    role,
  });
}

async function adminSummary(
  target: FastifyInstance,
  admin: AuthUser,
  query = '',
): Promise<ActivityFeedResponse> {
  const session = createSession(db, { userId: admin.id, ttlDays: 7 }, config.sessionSecret);
  const response = await target.inject({
    method: 'GET',
    url: `/api/admin/activity${query}`,
    headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
  });
  expect(response.statusCode).toBe(200);
  return ActivityFeedResponseSchema.parse(response.json());
}

/** Only `target` has watch history, so the server summary is that one user's numbers. */
function watchStats(target: AuthUser, total: number | undefined) {
  const getHistoryForUser = vi.fn(async (): Promise<WatchHistoryResponse> => ({
    configured: true,
    hasMore: true,
    ...(total !== undefined ? { total } : {}),
    items: [1, 2, 3].map((n) => ({
      id: `play-${n}`,
      title: `Play ${n}`,
      mediaType: 'movie',
      date: `2026-12-0${n}T12:00:00.000Z`,
      durationSeconds: 100,
      percentComplete: 100,
    })),
  }));
  const registry = createPersonalStatsSourceRegistry([
    {
      id: 'fake-watch',
      serviceSlug: 'fakewatch',
      isConfigured: () => true,
      handles: (user) => user.id === target.id,
      provider: {
        getStatsForUser: async () => ({ configured: false, reason: 'unused' }),
        getHistoryForUser,
        clearCache: () => undefined,
      },
    },
  ]);
  return { registry, getHistoryForUser };
}

function recentItems(prefix: string, count: number): SourceRecentRequestItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i}`,
    domain: 'media',
    mediaType: 'movie',
    externalId: String(i),
    title: `${prefix} ${i}`,
    subtitle: null,
    imageUrl: null,
    status: 'pending',
    requestedBy: null,
    createdAt: `2026-11-0${i + 1}T00:00:00.000Z`,
    group: null,
    book: null,
  }));
}

/** `target` is the only user with requests in these fake integrations. */
function fakeSource(
  id: string,
  target: AuthUser,
  items: number,
  countForViewer?: RequestSource['countForViewer'],
): RequestSource {
  return {
    id,
    label: id,
    domain: 'media',
    mediaTypes: ['movie'],
    nativeInbox: false,
    isConfigured: () => true,
    listRecent: async ({ viewer }) => (viewer.id === target.id ? recentItems(id, items) : []),
    ...(countForViewer !== undefined ? { countForViewer } : {}),
  };
}

async function appWithRequests(sources: readonly RequestSource[]): Promise<FastifyInstance> {
  const requestSources = createRequestSourceRegistry();
  for (const source of sources) requestSources.register(source);
  return buildApp({ config, db, logger: false, startBackgroundWorkers: false, requestSources });
}

describe('exact watched totals', () => {
  it('uses the upstream total in the admin summary', async () => {
    const admin = addUser('admin', 'admin');
    const alice = addUser('alice');
    const { registry, getHistoryForUser } = watchStats(alice, 812);
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      personalStatsSources: registry,
    });

    const { summary } = await adminSummary(app, admin);

    expect(summary.byKind).toEqual([{ kind: 'watched', count: 812 }]);
    expect(summary.byUser).toEqual([
      expect.objectContaining({ count: 812, user: expect.objectContaining({ id: alice.id }) }),
    ]);
    expect(getHistoryForUser).toHaveBeenCalledWith(expect.objectContaining({ id: alice.id }), {
      start: 0,
      length: 1,
    });
  });

  it('counts fetched plays when the upstream reports no total', async () => {
    const admin = addUser('admin', 'admin');
    const alice = addUser('alice');
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      personalStatsSources: watchStats(alice, undefined).registry,
    });

    const { summary } = await adminSummary(app, admin);

    expect(summary.byKind).toEqual([{ kind: 'watched', count: 3 }]);
  });

  it('reports recordsFiltered from Tautulli as the total', async () => {
    const alice = addUser('alice');
    const client = createTautulliClient({
      config,
      fetchImpl: vi.fn<typeof fetch>(
        async () =>
          new Response(
            JSON.stringify({
              response: {
                result: 'success',
                data: {
                  recordsFiltered: 812,
                  data: [{ row_id: 1, title: 'Dune', media_type: 'movie', date: 1710000000, duration: 10 }],
                },
              },
            }),
          ),
      ),
    });

    const history = await client.getHistoryForUser(alice, { start: 0, length: 1 });

    expect(history).toMatchObject({ configured: true, total: 812 });
  });
});

describe('exact requested totals', () => {
  it('mixes exact counts with fetched rows for sources that cannot count', async () => {
    const admin = addUser('admin', 'admin');
    const alice = addUser('alice');
    app = await appWithRequests([
      fakeSource('alpha', alice, 2, async ({ viewer }) => (viewer.id === alice.id ? 140 : 0)),
      fakeSource('beta', alice, 4),
    ]);

    const { summary } = await adminSummary(app, admin);

    expect(summary.byKind).toEqual([{ kind: 'requested', count: 144 }]);
    expect(summary.byService).toEqual([
      { serviceSlug: 'alpha', count: 140 },
      { serviceSlug: 'beta', count: 4 },
    ]);
  });

  it('falls back to fetched rows and logs when a count fails or is unknown', async () => {
    const admin = addUser('admin', 'admin');
    const alice = addUser('alice');
    app = await appWithRequests([
      fakeSource('alpha', alice, 2, async () => {
        throw new Error('count exploded');
      }),
      fakeSource('gamma', alice, 3, async () => null),
    ]);
    const warn = vi.spyOn(app.log, 'warn');

    const { summary } = await adminSummary(app, admin);

    expect(summary.byService).toEqual([
      { serviceSlug: 'gamma', count: 3 },
      { serviceSlug: 'alpha', count: 2 },
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'alpha' }),
      'Request source count failed; counting fetched requests instead',
    );
  });

  it('leaves requests out when the kind filter asks only for watched', async () => {
    const admin = addUser('admin', 'admin');
    const alice = addUser('alice');
    const count = vi.fn(async () => 140);
    app = await appWithRequests([fakeSource('alpha', alice, 2, count)]);

    const { summary } = await adminSummary(app, admin, '?kinds=watched');

    expect(summary.byKind.map((row) => row.kind)).not.toContain('requested');
    expect(count).not.toHaveBeenCalled();
  });
});

describe('request source counts', () => {
  const countContext = (viewer: AuthUser) => ({ viewer, log });

  it('Seerr returns totalResults for the viewer alone', async () => {
    const alice = addUser('alice', 'admin');
    const listRequests = vi.fn(async () => ({
      configured: true,
      scope: 'mine' as const,
      totalResults: 57,
      requests: [],
      hasMore: true,
      seerrUrl: null,
    }));
    const source = createSeerrRequestSource({
      seerr: { isConfigured: true, listRequests } as unknown as MediaRequestProvider,
    });

    await expect(source.countForViewer?.(countContext(alice))).resolves.toBe(57);
    expect(listRequests).toHaveBeenCalledWith(alice, { allUsers: false, take: 1 });
  });

  it('Seerr counts 0 for a viewer with no Seerr user', async () => {
    const alice = addUser('alice');
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).not.toContain('/api/v1/request');
      return new Response(JSON.stringify({ pageInfo: { results: 0 }, results: [] }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    const source = createSeerrRequestSource({ seerr: createSeerrClient({ config, fetchImpl }) });

    await expect(source.countForViewer?.(countContext(alice))).resolves.toBe(0);
  });

  it("books counts only the viewer's stored requests", async () => {
    const alice = addUser('alice');
    const bob = addUser('bob');
    const request = (user: AuthUser, title: string) =>
      createBookRequest(db, user, {
        kind: 'ebook',
        externalId: title,
        title,
        authors: ['A'],
        publishYear: null,
        isbn: null,
        coverUrl: null,
        provider: null,
        seriesName: null,
        seriesPosition: null,
        sourceUrl: null,
        note: '',
      });
    request(alice, 'one');
    request(alice, 'two');
    request(bob, 'three');
    const source = createBooksRequestSource({
      db,
      bookReconciler: {} as BookReconciler,
      bookCancellation: {} as BookCancellation,
    });

    await expect(source.countForViewer?.(countContext(alice))).resolves.toBe(2);
  });

  it('Ombi counts the linked account list and 0 without a link', async () => {
    const alice = addUser('alice');
    const listRequests = vi.fn(async () => new Array(31).fill({}));
    const lookupUser = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'linked', user: { userName: 'alice-ombi' } })
      .mockResolvedValueOnce({ kind: 'missing' });
    const source = createOmbiRequestSource({
      ombi: { listRequests, lookupUser } as unknown as OmbiClient,
    });

    await expect(source.countForViewer?.(countContext(alice))).resolves.toBe(31);
    await expect(source.countForViewer?.(countContext(alice))).resolves.toBe(0);
    expect(listRequests).toHaveBeenCalledTimes(1);
    expect(listRequests).toHaveBeenCalledWith('alice-ombi');
  });

  it('TrackSeerr counts own rows of a complete list, and gives up on a partial one', async () => {
    const alice = addUser('alice');
    const page = (hasMore: boolean) => ({
      requests: [{ requestedByViewer: true }, { requestedByViewer: true }, { requestedByViewer: false }],
      total: hasMore ? 900 : 3,
      hasMore,
    });
    const listRequests = vi.fn().mockResolvedValueOnce(page(false)).mockResolvedValueOnce(page(true));
    const source = createTrackseerrRequestSource({
      trackseerr: { isConfigured: true, listRequests } as unknown as MusicRequestProvider,
      db,
    });

    await expect(source.countForViewer?.(countContext(alice))).resolves.toBe(2);
    await expect(source.countForViewer?.(countContext(alice))).resolves.toBeNull();
    expect(listRequests).toHaveBeenCalledWith(alice, { page: 1, pageSize: 200 });
  });
});
