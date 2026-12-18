import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser, CreateBookRequest } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createBookRequest as insertBookRequest,
  getBookRequestById,
  listOpenBookRequests,
} from '../db/bookRequests.js';
import { createTestBookReconciler as createBookReconciler } from './helpers/capabilityShared.js';
import type { AudiobookshelfClient, BookLibraryProvider } from '../providers/index.js';
import { countUnreadNotifications } from '../services/notifications/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

function createBookRequest(
  database: Database.Database,
  user: AuthUser,
  input: { kind: 'ebook' | 'audiobook'; title: string; authors: string[] },
) {
  const full: CreateBookRequest = {
    ...input,
    provider: null,
    coverUrl: null,
    externalId: null,
    publishYear: null,
    isbn: null,
    seriesName: null,
    seriesPosition: null,
    sourceUrl: null,
    note: '',
  };
  return insertBookRequest(database, user, full);
}

interface Entry {
  readonly title: string;
  readonly authors: string[];
}

function ebookLibrary(
  entries: ReadonlyArray<Entry>,
  onQuery?: (query: string | undefined) => void,
): BookLibraryProvider {
  return {
    isConfigured: true,
    listBooks: vi.fn(async (params) => {
      onQuery?.(params.query);
      return {
        configured: true,
        feed: 'all' as const,
        query: params.query ?? '',
        hasMore: false,
        nextOffset: null,
        books: entries.map((e, i) => ({
          id: i + 1,
          title: e.title,
          authors: e.authors,
          summary: '',
          published: '',
          categories: [],
          hasCover: false,
          formats: [{ format: 'epub' as const, label: 'EPUB', mimeType: 'application/epub+zip' }],
        })),
      };
    }),
    fetchCover: vi.fn(async () => null),
    fetchDownload: vi.fn(async () => null),
  };
}

function absClient(entries: ReadonlyArray<Entry>): AudiobookshelfClient {
  return {
    isConfigured: () => true,
    listAudiobooks: vi.fn(async () => ({
      configured: true,
      total: entries.length,
      items: entries.map((e, i) => ({
        id: `abs-${i}`,
        libraryId: 'lib-1',
        title: e.title,
        subtitle: null,
        authors: e.authors,
        narrators: [],
        seriesName: null,
        publishedYear: null,
        description: null,
        genres: [],
        durationSeconds: 1000,
        numChapters: 1,
        addedAt: '2026-12-15T00:00:00.000Z',
        coverUrl: '/c',
        downloadUrl: '/d',
      })),
    })),
    fetchCover: vi.fn(async () => null),
    fetchDownloadStream: vi.fn(async () => null),
  };
}

describe('book request reconcile against libraries', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(opts: {
    calibreWeb?: BookLibraryProvider;
    audiobookshelf?: AudiobookshelfClient;
  }): Promise<{ app: FastifyInstance; db: Database.Database; user: AuthUser; cookie: string }> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const database = openDatabase(':memory:');
    db = database;
    const user = upsertUser(database, {
      plexUserId: '77701',
      username: 'reader',
      email: 'reader@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db: database,
      calibreWeb: opts.calibreWeb,
      audiobookshelf: opts.audiobookshelf,
      logger: false,
    });
    return {
      app,
      db: database,
      user,
      cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    };
  }

  async function list(server: FastifyInstance, cookie: string): Promise<void> {
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/books',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
  }

  function statusOf(database: Database.Database, id: number): string | undefined {
    return getBookRequestById(database, id)?.status;
  }

  it('does not starve the oldest open request when newer ones are absent from the library', async () => {
    const library = ebookLibrary([{ title: 'Oldest Present Book', authors: ['Ann Author'] }]);
    const ctx = await setup({ calibreWeb: library });
    const oldest = createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: 'Oldest Present Book',
      authors: ['Ann Author'],
    });
    for (let i = 0; i < 14; i += 1) {
      createBookRequest(ctx.db, ctx.user, {
        kind: 'ebook',
        title: `Missing Title Number ${i}`,
        authors: ['Zed Writer'],
      });
    }

    for (let call = 0; call < 3; call += 1) {
      await list(ctx.app, ctx.cookie);
    }

    expect(statusOf(ctx.db, oldest.id)).toBe('available');
  });

  it.each([
    ['We Are Legion (We Are Bob)', 'We Are Legion (We Are Bob) (Bobiverse Book 1)'],
    ['We Are Legion (We Are Bob)', 'We Are Legion: Bobiverse, Book 1'],
    ['We Are Legion (We Are Bob)', 'We Are Legion, Book 1'],
    ['The Lincoln Lawyer', 'Lincoln Lawyer, The'],
    ['Lincoln Lawyer', 'The Lincoln Lawyer [Mickey Haller #1]'],
  ])('matches request "%s" to library title "%s"', async (requested, inLibrary) => {
    const ctx = await setup({ calibreWeb: ebookLibrary([{ title: inLibrary, authors: ['Dennis Taylor'] }]) });
    const req = createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: requested,
      authors: ['Dennis Taylor'],
    });
    await list(ctx.app, ctx.cookie);
    expect(statusOf(ctx.db, req.id)).toBe('available');
  });

  it('notifies the requester once when a request flips, however often the list is reloaded', async () => {
    const ctx = await setup({ calibreWeb: ebookLibrary([{ title: 'Notify Me', authors: ['Ann Author'] }]) });
    createBookRequest(ctx.db, ctx.user, { kind: 'ebook', title: 'Notify Me', authors: ['Ann Author'] });
    createBookRequest(ctx.db, ctx.user, { kind: 'ebook', title: 'Still Missing', authors: ['Ann Author'] });
    for (let call = 0; call < 3; call += 1) {
      await list(ctx.app, ctx.cookie);
    }
    expect(countUnreadNotifications(ctx.db, ctx.user.id)).toBe(1);
  });

  it('sends the primary title, without parentheticals, to the provider', async () => {
    const queries: Array<string | undefined> = [];
    const ctx = await setup({
      calibreWeb: ebookLibrary([], (q) => queries.push(q)),
    });
    createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: 'We Are Legion (We Are Bob)',
      authors: ['Dennis Taylor'],
    });
    await list(ctx.app, ctx.cookie);
    expect(queries).toEqual(['We Are Legion']);
  });

  it('logs a provider failure and keeps the request open without crashing', async () => {
    const library = ebookLibrary([]);
    vi.mocked(library.listBooks).mockRejectedValue(new Error('calibre search blew up'));
    const ctx = await setup({ calibreWeb: library });
    const warn = vi.spyOn(ctx.app.log, 'warn');
    const req = createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: 'Anything',
      authors: ['Some Author'],
    });
    await list(ctx.app, ctx.cookie);
    expect(statusOf(ctx.db, req.id)).toBe('pending');
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'calibre-web',
        requestId: req.id,
        err: 'calibre search blew up',
      }),
      expect.any(String),
    );
  });

  it('does not satisfy an ebook request from an audiobook with the same title', async () => {
    const ctx = await setup({
      calibreWeb: ebookLibrary([]),
      audiobookshelf: absClient([{ title: 'Project Hail Mary', authors: ['Andy Weir'] }]),
    });
    const req = createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });
    await list(ctx.app, ctx.cookie);
    expect(statusOf(ctx.db, req.id)).toBe('pending');
  });
});

describe('book reconcile matching and sweep behaviour', () => {
  let db: Database.Database | undefined;
  afterEach(() => {
    db?.close();
    db = undefined;
    vi.useRealTimers();
  });

  function fresh(): { db: Database.Database; user: AuthUser } {
    const database = openDatabase(':memory:');
    db = database;
    const user = upsertUser(database, {
      plexUserId: '88801',
      username: 'sweeper',
      email: null,
      thumb: null,
      role: 'user',
    });
    return { db: database, user };
  }

  const noopLogger = () => ({ warn: vi.fn() });

  async function matchOutcome(requested: string, inLibrary: string): Promise<string | undefined> {
    const ctx = fresh();
    const req = createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: requested,
      authors: ['Some Author'],
    });
    const reconciler = createBookReconciler({
      db: ctx.db,
      bookLibrary: ebookLibrary([{ title: inLibrary, authors: ['Some Author'] }]),
      logger: noopLogger(),
    });
    await reconciler.reconcileAllOpen();
    const status = getBookRequestById(ctx.db, req.id)?.status;
    ctx.db.close();
    db = undefined;
    return status;
  }

  it.each([
    ['We Are Legion (We Are Bob)', 'We Are Legion (We Are Bob) (Bobiverse Book 1)'],
    ['The Lincoln Lawyer', 'Lincoln Lawyer, The'],
    ['The Lincoln Lawyer', 'The Lincoln Lawyer: A Novel'],
    ['Lincoln Lawyer, The', 'The Lincoln Lawyer: A Novel'],
    ['Project Hail Mary', 'Project Hail Mary'],
    ['Mistborn: The Final Empire', 'Mistborn: The Final Empire'],
  ])('flips "%s" against library "%s"', async (requested, inLibrary) => {
    expect(await matchOutcome(requested, inLibrary)).toBe('available');
  });

  it.each([
    ['Mistborn: The Final Empire', 'Mistborn: The Hero of Ages'],
    ['Dune: Messiah', 'Dune'],
    ['Dune', 'Dune: Messiah'],
  ])('does not flip "%s" against library "%s"', async (requested, inLibrary) => {
    expect(await matchOutcome(requested, inLibrary)).toBe('pending');
  });

  it('lazy reconcile skips requests checked within five minutes; the sweep ignores the throttle', async () => {
    const ctx = fresh();
    createBookRequest(ctx.db, ctx.user, { kind: 'ebook', title: 'Absent Book', authors: ['A B'] });
    const library = ebookLibrary([]);
    const reconciler = createBookReconciler({ db: ctx.db, bookLibrary: library, logger: noopLogger() });
    await reconciler.reconcile(listOpenBookRequests(ctx.db));
    await reconciler.reconcile(listOpenBookRequests(ctx.db));
    expect(library.listBooks).toHaveBeenCalledTimes(1);
    await reconciler.reconcileAllOpen();
    expect(library.listBooks).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight lookup across concurrent calls for the same query', async () => {
    const ctx = fresh();
    createBookRequest(ctx.db, ctx.user, { kind: 'ebook', title: 'Shared Query', authors: ['A B'] });
    const library = ebookLibrary([]);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = vi.mocked(library.listBooks).getMockImplementation();
    vi.mocked(library.listBooks).mockImplementation(async (params) => {
      await gate;
      return inner ? inner(params) : Promise.reject(new Error('no impl'));
    });
    const reconciler = createBookReconciler({ db: ctx.db, bookLibrary: library, logger: noopLogger() });
    const open = listOpenBookRequests(ctx.db);
    const a = reconciler.reconcileAllOpen();
    const b = reconciler.reconcileAllOpen();
    const c = reconciler.reconcile(open);
    await Promise.resolve();
    release();
    await Promise.all([a, b, c]);
    expect(library.listBooks).toHaveBeenCalledTimes(1);
  });

  it('does not report a request as available when the flip lost a race', async () => {
    const ctx = fresh();
    const req = createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: 'Raced Book',
      authors: ['A B'],
    });
    const library = ebookLibrary([{ title: 'Raced Book', authors: ['A B'] }]);
    const inner = vi.mocked(library.listBooks).getMockImplementation();
    vi.mocked(library.listBooks).mockImplementation(async (params) => {
      ctx.db.prepare("UPDATE book_requests SET status = 'rejected' WHERE id = ?").run(req.id);
      return inner ? inner(params) : Promise.reject(new Error('no impl'));
    });
    const onAvailable = vi.fn();
    const reconciler = createBookReconciler({
      db: ctx.db,
      bookLibrary: library,
      logger: noopLogger(),
      onAvailable,
    });
    const result = await reconciler.reconcile([req]);
    expect(result[0]?.status).toBe('rejected');
    expect(onAvailable).not.toHaveBeenCalled();
    const sweep = await reconciler.reconcileAllOpen();
    expect(sweep.available).toBe(0);
  });

  it('retries an available notification whose delivery failed, then sends it exactly once', async () => {
    const ctx = fresh();
    const req = createBookRequest(ctx.db, ctx.user, {
      kind: 'ebook',
      title: 'Lost Notice',
      authors: ['A B'],
    });
    const library = ebookLibrary([{ title: 'Lost Notice', authors: ['A B'] }]);
    const onAvailable = vi
      .fn<(record: unknown) => Promise<void>>()
      .mockRejectedValueOnce(new Error('smtp down'))
      .mockResolvedValue(undefined);
    const reconciler = createBookReconciler({
      db: ctx.db,
      bookLibrary: library,
      logger: noopLogger(),
      onAvailable,
    });
    const notifiedAt = (): unknown =>
      ctx.db.prepare('SELECT available_notified_at AS at FROM book_requests WHERE id = ?').get(req.id);

    const first = await reconciler.reconcileAllOpen();
    await reconciler.idle();
    expect(first.available).toBe(1);
    expect(onAvailable).toHaveBeenCalledTimes(1);
    expect(getBookRequestById(ctx.db, req.id)?.status).toBe('available');
    expect(notifiedAt()).toEqual({ at: null });

    await reconciler.reconcileAllOpen();
    await reconciler.idle();
    expect(onAvailable).toHaveBeenCalledTimes(2);
    expect(onAvailable.mock.calls[1]?.[0]).toMatchObject({ id: req.id, status: 'available' });
    expect(notifiedAt()).not.toEqual({ at: null });

    await reconciler.reconcileAllOpen();
    await reconciler.idle();
    expect(onAvailable).toHaveBeenCalledTimes(2);
  });

  it('does not re-notify when delivery succeeded on the first pass', async () => {
    const ctx = fresh();
    createBookRequest(ctx.db, ctx.user, { kind: 'ebook', title: 'Delivered', authors: ['A B'] });
    const onAvailable = vi.fn(async () => undefined);
    const reconciler = createBookReconciler({
      db: ctx.db,
      bookLibrary: ebookLibrary([{ title: 'Delivered', authors: ['A B'] }]),
      logger: noopLogger(),
      onAvailable,
    });
    await reconciler.reconcileAllOpen();
    await reconciler.idle();
    await reconciler.reconcileAllOpen();
    await reconciler.idle();
    expect(onAvailable).toHaveBeenCalledTimes(1);
  });

  it('listOpenBookRequests carries library_checked_at for ordering', () => {
    const ctx = fresh();
    const req = createBookRequest(ctx.db, ctx.user, { kind: 'ebook', title: 'Checked', authors: ['A B'] });
    ctx.db.prepare('UPDATE book_requests SET library_checked_at = ? WHERE id = ?').run('2026-12-01T00:00:00.000Z', req.id);
    const open = listOpenBookRequests(ctx.db);
    expect(open[0]).toMatchObject({ id: req.id, libraryCheckedAt: '2026-12-01T00:00:00.000Z' });
  });

  it('stops a sweep after repeated failures from one provider and logs one summary warning', async () => {
    const ctx = fresh();
    for (let i = 0; i < 40; i += 1) {
      createBookRequest(ctx.db, ctx.user, { kind: 'ebook', title: `Unique Title ${i}`, authors: ['A B'] });
    }
    const library = ebookLibrary([]);
    vi.mocked(library.listBooks).mockRejectedValue(new Error('calibre down'));
    const logger = noopLogger();
    const reconciler = createBookReconciler({ db: ctx.db, bookLibrary: library, logger });
    await reconciler.reconcileAllOpen();
    expect(vi.mocked(library.listBooks).mock.calls.length).toBeLessThan(40);
    const summaries = logger.warn.mock.calls.filter(([, msg]) => /aborted|stopp/i.test(String(msg)));
    expect(summaries).toHaveLength(1);
  });
});
