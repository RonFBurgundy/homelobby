import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type {
  BookCollectionsResponse,
  BooksListResponse,
  CreateMediaRequestResponse,
  SeerrHomeResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import type { MediaRequestProvider } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createEbookLibrarySourceRegistry,
  type EbookLibrarySource,
} from '../services/bookLibrary/index.js';
import { createLibraryTitleSourceRegistry } from '../services/libraryIndex/index.js';
import { createRequestSourceRegistry } from '../services/requests/index.js';
import type { SourceRecentRequestItem } from '../services/requests/types.js';

function stubOf<T>(partial: Partial<T>): T {
  return partial as T;
}

describe('upstream SWR caching on books, media home, and recent requests routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  function createSessionAuth(
    database: Database.Database,
    sessionSecret: string,
    opts: { readonly plexUserId: string; readonly username: string; readonly role: 'admin' | 'user' },
  ): { readonly cookieHeader: string; readonly csrfToken: string; readonly userId: number } {
    const user = upsertUser(database, {
      plexUserId: opts.plexUserId,
      username: opts.username,
      email: `${opts.username}@example.com`,
      thumb: null,
      role: opts.role,
    });
    const session = createSession(database, { userId: user.id, ttlDays: 14 }, sessionSecret);
    return {
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
      userId: user.id,
    };
  }

  it('caches /api/books (offset=0, query="") and /api/books/collections, keeps searches/offsets live, honours no-cache, and invalidates on library index rebuild', async () => {
    let clock = 10_000;
    const listBooks = vi.fn<EbookLibrarySource['listBooks']>(async ({ feed = 'new', query = '', offset = 0 }) => {
      const response: BooksListResponse = {
        configured: true,
        feed,
        query,
        books: [
          {
            id: 1,
            title: `Book ${feed} ${query || 'base'} ${offset}`,
            authors: ['Author A'],
            summary: 'Test summary',
            published: '2024',
            categories: [],
            hasCover: false,
            formats: [],
            seriesName: null,
            seriesPosition: null,
            hasAudiobook: false,
            libraryMatches: [],
          },
        ],
        hasMore: false,
        nextOffset: null,
      };
      return response;
    });

    const listCollections = vi.fn<NonNullable<EbookLibrarySource['listCollections']>>(async () => {
      const response: BookCollectionsResponse = {
        configured: true,
        shelves: [{ id: '1', kind: 'shelf', name: 'Favorites', itemCount: 3 }],
        series: [{ id: '2', kind: 'series', name: 'Dune', itemCount: 6 }],
      };
      return response;
    });

    const ebookSources = createEbookLibrarySourceRegistry();
    ebookSources.register({
      sourceId: 'fake-ebook',
      label: 'Fake Ebook',
      isAvailable: () => true,
      listBooks,
      listCollections,
      fetchCover: async () => null,
      fetchDownload: async () => null,
    });

    let releaseRebuild!: () => void;
    const rebuildGate = new Promise<void>((resolve) => {
      releaseRebuild = resolve;
    });
    let markRebuildFinished!: () => void;
    const rebuildFinished = new Promise<void>((resolve) => {
      markRebuildFinished = resolve;
    });

    const titleSources = createLibraryTitleSourceRegistry();
    titleSources.register({
      id: 'fake-ebook',
      format: 'ebook',
      isConfigured: () => true,
      async *listAllTitles() {
        await rebuildGate;
        yield { externalId: '1', title: 'Book hot base 0', authors: ['Author A'] };
        markRebuildFinished();
      },
    });

    db = openDatabase(':memory:');
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const admin = createSessionAuth(db, config.sessionSecret, {
      plexUserId: '100',
      username: 'admin',
      role: 'admin',
    });
    app = await buildApp({
      config,
      db,
      logger: false,
      ebookLibrarySources: ebookSources,
      libraryTitleSources: titleSources,
      startBackgroundWorkers: true,
      libraryIndexTiming: { startupDelayMs: 5, intervalMs: 60_000 },
      upstreamCacheNow: () => clock,
    });

    // 1. Two calls to /api/books?feed=hot within freshMs only call upstream once.
    const r1 = await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot',
      headers: { cookie: admin.cookieHeader },
    });
    expect(r1.statusCode).toBe(200);
    clock += 10_000;
    const r2 = await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot',
      headers: { cookie: admin.cookieHeader },
    });
    expect(r2.statusCode).toBe(200);
    expect(listBooks).toHaveBeenCalledTimes(1);

    // 2. Different feed uses a separate cache key.
    const rNew = await app.inject({
      method: 'GET',
      url: '/api/books?feed=new',
      headers: { cookie: admin.cookieHeader },
    });
    expect(rNew.statusCode).toBe(200);
    expect(listBooks).toHaveBeenCalledTimes(2);

    // 3. Searches and offset > 0 stay live (never cached).
    await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot&q=dune',
      headers: { cookie: admin.cookieHeader },
    });
    await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot&q=dune',
      headers: { cookie: admin.cookieHeader },
    });
    expect(listBooks).toHaveBeenCalledTimes(4);

    await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot&offset=24',
      headers: { cookie: admin.cookieHeader },
    });
    await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot&offset=24',
      headers: { cookie: admin.cookieHeader },
    });
    expect(listBooks).toHaveBeenCalledTimes(6);

    // 4. Cache-Control: no-cache forces a fresh upstream call.
    const rNoCache = await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot',
      headers: { cookie: admin.cookieHeader, 'cache-control': 'no-cache' },
    });
    expect(rNoCache.statusCode).toBe(200);
    expect(listBooks).toHaveBeenCalledTimes(7);

    // 5. /api/books/collections caches within freshMs and honours no-cache.
    const c1 = await app.inject({
      method: 'GET',
      url: '/api/books/collections',
      headers: { cookie: admin.cookieHeader },
    });
    expect(c1.statusCode).toBe(200);
    const c2 = await app.inject({
      method: 'GET',
      url: '/api/books/collections',
      headers: { cookie: admin.cookieHeader },
    });
    expect(c2.statusCode).toBe(200);
    expect(listCollections).toHaveBeenCalledTimes(1);

    const cNoCache = await app.inject({
      method: 'GET',
      url: '/api/books/collections',
      headers: { cookie: admin.cookieHeader, 'cache-control': 'no-cache' },
    });
    expect(cNoCache.statusCode).toBe(200);
    expect(listCollections).toHaveBeenCalledTimes(2);

    // 6. Completing a library index rebuild for books invalidates both books list and collections caches.
    releaseRebuild();
    await rebuildFinished;
    // Allow store.replaceSource + onRebuild callback to run on the next microtask/tick.
    await new Promise((resolve) => setTimeout(resolve, 25));

    await app.inject({
      method: 'GET',
      url: '/api/books?feed=hot',
      headers: { cookie: admin.cookieHeader },
    });
    expect(listBooks).toHaveBeenCalledTimes(8);

    await app.inject({
      method: 'GET',
      url: '/api/books/collections',
      headers: { cookie: admin.cookieHeader },
    });
    expect(listCollections).toHaveBeenCalledTimes(3);
  });

  it('caches /api/requests/media/home across users, isolates /api/requests/recent per user, honours no-cache, and invalidates on media and book mutations', async () => {
    let clock = 50_000;
    const discoverHome = vi.fn<MediaRequestProvider['discoverHome']>(async () => {
      const response: SeerrHomeResponse = {
        configured: true,
        rows: [
          {
            key: 'trending',
            title: 'Trending',
            feed: 'trending',
            items: [],
          },
        ],
      };
      return response;
    });
    const createRequest = vi.fn<MediaRequestProvider['createRequest']>(async () => {
      const response: CreateMediaRequestResponse = {
        ok: true,
        requestId: 77,
        status: 'pending',canCancel: true,cancelRemovesRecordOnly: false,
      };
      return response;
    });
    const deleteRequest = vi.fn<MediaRequestProvider['deleteRequest']>(async () => ({ ok: true as const }));

    const seerr = stubOf<MediaRequestProvider>({
      isConfigured: true,
      discoverHome,
      createRequest,
      deleteRequest,
    });

    const listRecent = vi.fn(async (params: { readonly viewer: { readonly id: number } }) => {
      const item: SourceRecentRequestItem = {
        id: `fake-recent:${params.viewer.id}:1`,
        domain: 'media',
        mediaType: 'movie',
        externalId: '550',
        title: `Movie for user ${params.viewer.id}`,
        subtitle: null,
        imageUrl: null,
        status: 'pending',
        createdAt: '2026-01-01T00:00:00.000Z',
        requestedBy: `user-${params.viewer.id}`,
        group: null,
        book: null,
      };
      return [item];
    });

    const requestSources = createRequestSourceRegistry();
    requestSources.register({
      id: 'fake-recent',
      label: 'Fake Recent',
      domain: 'media',
      mediaTypes: ['movie', 'tv'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent,
    });

    db = openDatabase(':memory:');
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const alice = createSessionAuth(db, config.sessionSecret, {
      plexUserId: '201',
      username: 'alice',
      role: 'user',
    });
    const bob = createSessionAuth(db, config.sessionSecret, {
      plexUserId: '202',
      username: 'bob',
      role: 'user',
    });
    app = await buildApp({
      config,
      db,
      logger: false,
      seerr,
      requestSources,
      upstreamCacheNow: () => clock,
    });

    // 1. /api/requests/media/home is shared across users within freshMs.
    const h1 = await app.inject({
      method: 'GET',
      url: '/api/requests/media/home',
      headers: { cookie: alice.cookieHeader },
    });
    expect(h1.statusCode).toBe(200);
    const h2 = await app.inject({
      method: 'GET',
      url: '/api/requests/media/home',
      headers: { cookie: bob.cookieHeader },
    });
    expect(h2.statusCode).toBe(200);
    expect(discoverHome).toHaveBeenCalledTimes(1);

    // 2. Cache-Control: no-cache forces refresh on /api/requests/media/home.
    const hNoCache = await app.inject({
      method: 'GET',
      url: '/api/requests/media/home',
      headers: { cookie: alice.cookieHeader, 'cache-control': 'no-cache' },
    });
    expect(hNoCache.statusCode).toBe(200);
    expect(discoverHome).toHaveBeenCalledTimes(2);

    // 3. /api/requests/recent caches per user (Alice's second call hits cache, Bob gets his own call).
    const recAlice1 = await app.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: alice.cookieHeader },
    });
    expect(recAlice1.statusCode).toBe(200);
    const recAlice2 = await app.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: alice.cookieHeader },
    });
    expect(recAlice2.statusCode).toBe(200);
    expect(listRecent).toHaveBeenCalledTimes(1);

    const recBob = await app.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: bob.cookieHeader },
    });
    expect(recBob.statusCode).toBe(200);
    expect(listRecent).toHaveBeenCalledTimes(2);
    expect(recAlice1.json().items[0].title).toBe(`Movie for user ${alice.userId}`);
    expect(recBob.json().items[0].title).toBe(`Movie for user ${bob.userId}`);

    // 4. Cache-Control: no-cache forces refresh on /api/requests/recent.
    const recNoCache = await app.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: alice.cookieHeader, 'cache-control': 'no-cache' },
    });
    expect(recNoCache.statusCode).toBe(200);
    expect(listRecent).toHaveBeenCalledTimes(3);

    // 5. Creating a media request invalidates BOTH media home and recent requests caches.
    const postMedia = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: { mediaType: 'movie', mediaId: 550 },
    });
    expect(postMedia.statusCode).toBe(201);

    await app.inject({
      method: 'GET',
      url: '/api/requests/media/home',
      headers: { cookie: alice.cookieHeader },
    });
    expect(discoverHome).toHaveBeenCalledTimes(3);

    await app.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: alice.cookieHeader },
    });
    expect(listRecent).toHaveBeenCalledTimes(4);

    // 6. Cancelling a media request also invalidates BOTH media home and recent requests caches.
    const delMedia = await app.inject({
      method: 'DELETE',
      url: '/api/requests/media/requests/77',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
    });
    expect(delMedia.statusCode).toBe(200);

    await app.inject({
      method: 'GET',
      url: '/api/requests/media/home',
      headers: { cookie: alice.cookieHeader },
    });
    expect(discoverHome).toHaveBeenCalledTimes(4);

    await app.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: alice.cookieHeader },
    });
    expect(listRecent).toHaveBeenCalledTimes(5);

    // 7. Creating a book request invalidates recent requests cache.
    const postBook = await app.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        title: 'Dune',
        authors: ['Frank Herbert'],
        kind: 'ebook',
      },
    });
    expect(postBook.statusCode).toBe(201);

    await app.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: alice.cookieHeader },
    });
    expect(listRecent).toHaveBeenCalledTimes(6);
  });
});
