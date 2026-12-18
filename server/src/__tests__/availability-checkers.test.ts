import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { AuthUser, BookRequestRecord, CreateBookRequest } from '@homelobby/shared';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookRequest as insertBookRequest, getBookRequestById } from '../db/bookRequests.js';
import { createBookReconciler } from '../services/bookReconcile.js';
import {
  createAvailabilityCheckerRegistry,
  type AvailabilityChecker,
} from '../services/availability/index.js';

function fakeChecker(
  id: string,
  kinds: readonly string[],
  entries: ReadonlyArray<{ title: string; authors: string[] }>,
  overrides: Partial<AvailabilityChecker> = {},
): AvailabilityChecker & { search: ReturnType<typeof vi.fn> } {
  return {
    id,
    kinds,
    isConfigured: () => true,
    search: vi.fn(async () => entries),
    ...overrides,
  } as AvailabilityChecker & { search: ReturnType<typeof vi.fn> };
}

describe('availability checker registry', () => {
  it('rejects invalid slugs and duplicates', () => {
    const registry = createAvailabilityCheckerRegistry();
    expect(() => registry.register(fakeChecker('Bad Id', ['ebook'], []))).toThrow(/Invalid/);
    registry.register(fakeChecker('one', ['ebook'], []));
    expect(() => registry.register(fakeChecker('one', ['ebook'], []))).toThrow(/Duplicate/);
  });

  it('returns every configured checker for a kind and skips unconfigured ones', () => {
    const registry = createAvailabilityCheckerRegistry([
      fakeChecker('a', ['ebook'], []),
      fakeChecker('b', ['ebook', 'comic'], []),
      fakeChecker('c', ['ebook'], [], { isConfigured: () => false }),
    ]);
    expect(registry.forKind('ebook').map((c) => c.id)).toEqual(['a', 'b']);
    expect(registry.forKind('comic').map((c) => c.id)).toEqual(['b']);
    expect(registry.forKind('audiobook')).toEqual([]);
  });
});

describe('book reconciler with pluggable checkers', () => {
  let db: Database.Database | undefined;
  afterEach(() => {
    db?.close();
    db = undefined;
  });

  function fresh(): { db: Database.Database; user: AuthUser } {
    const database = openDatabase(':memory:');
    db = database;
    const user = upsertUser(database, {
      plexUserId: '88802',
      username: 'checker-user',
      email: null,
      thumb: null,
      role: 'user',
    });
    return { db: database, user };
  }

  function addRequest(ctx: { db: Database.Database; user: AuthUser }, title: string): BookRequestRecord {
    const input: CreateBookRequest = {
      kind: 'ebook',
      title,
      authors: ['Some Author'],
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
    return insertBookRequest(ctx.db, ctx.user, input);
  }

  it('flips a request when a later checker for the same kind matches', async () => {
    const ctx = fresh();
    const req = addRequest(ctx, 'Shared Shelf');
    const miss = fakeChecker('first', ['ebook'], []);
    const hit = fakeChecker('second', ['ebook'], [{ title: 'Shared Shelf', authors: ['Some Author'] }]);
    const reconciler = createBookReconciler({
      db: ctx.db,
      checkers: createAvailabilityCheckerRegistry([miss, hit]),
      logger: { warn: vi.fn() },
    });
    await reconciler.reconcileAllOpen();
    expect(miss.search).toHaveBeenCalledTimes(1);
    expect(hit.search).toHaveBeenCalledTimes(1);
    expect(getBookRequestById(ctx.db, req.id)?.status).toBe('available');
  });

  it('isolates a failing checker so another can still flip the request', async () => {
    const ctx = fresh();
    const req = addRequest(ctx, 'Isolated Failure');
    const warn = vi.fn();
    const broken = fakeChecker('broken', ['ebook'], [], {
      search: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    const hit = fakeChecker('good', ['ebook'], [{ title: 'Isolated Failure', authors: ['Some Author'] }]);
    const reconciler = createBookReconciler({
      db: ctx.db,
      checkers: createAvailabilityCheckerRegistry([broken, hit]),
      logger: { warn },
    });
    await reconciler.reconcileAllOpen();
    expect(getBookRequestById(ctx.db, req.id)?.status).toBe('available');
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ checker: 'broken', err: 'boom' }),
      expect.any(String),
    );
  });

  it('does not query unconfigured checkers', async () => {
    const ctx = fresh();
    addRequest(ctx, 'Nobody Home');
    const off = fakeChecker('off', ['ebook'], [], { isConfigured: () => false });
    const reconciler = createBookReconciler({
      db: ctx.db,
      checkers: createAvailabilityCheckerRegistry([off]),
      logger: { warn: vi.fn() },
    });
    await reconciler.reconcileAllOpen();
    expect(off.search).not.toHaveBeenCalled();
  });

  it('flips a comic-kind request through a fake checker with no core edits', async () => {
    // book_requests.kind is CHECK-constrained to ebook/audiobook, so a comic row
    // cannot be inserted yet (needs a later migration). Drive the reconciler
    // directly with a comic-kind record backed by a real row id.
    const ctx = fresh();
    const row = addRequest(ctx, 'Saga Volume One');
    const comicKind = 'comic' as unknown as BookRequestRecord['kind'];
    const comicRequest: BookRequestRecord = { ...row, kind: comicKind };
    const fakelib = fakeChecker('fakelib', ['comic'], [{ title: 'Saga Volume One', authors: ['Some Author'] }]);
    const reconciler = createBookReconciler({
      db: ctx.db,
      checkers: createAvailabilityCheckerRegistry([fakelib]),
      logger: { warn: vi.fn() },
    });
    const [result] = await reconciler.reconcile([comicRequest]);
    expect(fakelib.search).toHaveBeenCalledTimes(1);
    expect(result?.status).toBe('available');
    expect(getBookRequestById(ctx.db, row.id)?.status).toBe('available');
  });
});
