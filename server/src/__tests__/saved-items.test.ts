import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  SAVED_ITEM_KINDS,
  SavedItemsResponseSchema,
  type AuthUser,
  type SaveItemRequest,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations, upsertUser } from '../db/index.js';
import { resetCorruptValueWarnings } from '../db/corruptData.js';
import { migration as bookBookmarksMigration } from '../db/migrations/068_book_bookmarks_to_saved_items.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type CreatedSession,
} from '../security/sessions.js';
import {
  createCollectService,
  UnknownCollectKindError,
} from '../services/collect/index.js';

interface Identity {
  readonly user: AuthUser;
  readonly cookie: string;
  readonly csrf: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly alice: Identity;
  readonly bob: Identity;
}

let apps: FastifyInstance[] = [];
let callCount = 0;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('network access is not allowed in tests');
    }),
  );
  resetCorruptValueWarnings();
});

afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function identityOf(user: AuthUser, session: CreatedSession): Identity {
  return {
    user,
    cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    csrf: session.csrfToken,
  };
}

async function setup(options: {
  readonly db?: Database.Database;
  readonly collectKinds?: readonly string[];
} = {}): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
  const db = options.db ?? openDatabase(':memory:');
  const alice = upsertUser(db, {
    plexUserId: 'plex-alice',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const bob = upsertUser(db, {
    plexUserId: 'plex-bob',
    username: 'bob',
    email: 'bob@example.com',
    thumb: null,
    role: 'user',
  });
  const app = await buildApp({
    config,
    db,
    logger: false,
    startBackgroundWorkers: false,
    ...(options.collectKinds !== undefined ? { collectKinds: options.collectKinds } : {}),
  });
  apps.push(app);
  return {
    app,
    db,
    alice: identityOf(
      alice,
      createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret),
    ),
    bob: identityOf(
      bob,
      createSession(db, { userId: bob.id, ttlDays: 7 }, config.sessionSecret),
    ),
  };
}

async function call(
  h: Harness,
  who: 'alice' | 'bob',
  method: 'GET' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const id = h[who];
  const res = await h.app.inject({
    method,
    url,
    remoteAddress: `10.3.${Math.floor(callCount / 250)}.${(callCount += 1) % 250}`,
    headers: { cookie: id.cookie, [CSRF_HEADER_NAME]: id.csrf },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = res.json();
    if (typeof parsed === 'object' && parsed !== null) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = {};
  }
  return { status: res.statusCode, body };
}

function makeItem(overrides: Partial<SaveItemRequest> = {}): SaveItemRequest {
  return {
    kind: 'audiobook',
    itemId: 'ab-1',
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    coverUrl: '/api/audiobooks/ab-1/cover',
    ...overrides,
  };
}

describe('migration 025_saved_items', () => {
  it('creates saved_items and its index on a fresh database', () => {
    const db = openDatabase(':memory:');
    const cols = db
      .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('saved_items')")
      .all();
    expect(cols.map((c) => c.name)).toEqual([
      'user_id',
      'kind',
      'item_id',
      'title',
      'authors',
      'cover_url',
      'created_at',
    ]);
    const idx = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_saved_items_user_created'",
      )
      .get();
    expect(idx?.name).toBe('idx_saved_items_user_created');
    db.close();
  });

  it('creates saved_items on a database at version 24 and cascades user deletes', () => {
    const db = openDatabase(':memory:');
    db.exec('DROP TABLE saved_items; DELETE FROM schema_migrations WHERE version = 25;');
    expect(
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'saved_items'").get(),
    ).toBeUndefined();

    runMigrations(db);
    const row = db
      .prepare<[], { name: string }>('SELECT name FROM schema_migrations WHERE version = 25')
      .get();
    expect(row?.name).toBe('025_saved_items');

    const user = upsertUser(db, {
      plexUserId: 'plex-temp',
      username: 'temp',
      email: null,
      thumb: null,
      role: 'user',
    });
    db.prepare(
      "INSERT INTO saved_items (user_id, kind, item_id, title, authors, cover_url, created_at) VALUES (?, 'audiobook', 'item-1', 'Title', '[]', NULL, '2026-01-01T00:00:00.000Z')",
    ).run(user.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    const remaining = db
      .prepare<[number], { n: number }>(
        'SELECT COUNT(*) AS n FROM saved_items WHERE user_id = ?',
      )
      .get(user.id);
    expect(remaining?.n).toBe(0);
    db.close();
  });
});

describe('collect service', () => {
  it('exposes sorted kinds copy, checks membership, and throws UnknownCollectKindError for unknown kinds', () => {
    const db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-svc',
      username: 'svc',
      email: null,
      thumb: null,
      role: 'user',
    });
    const collect = createCollectService({ db, kinds: ['movie', 'audiobook', 'movie'] });

    const kinds = collect.kinds();
    expect(kinds).toEqual(['audiobook', 'movie']);
    kinds.push('mutated');
    expect(collect.kinds()).toEqual(['audiobook', 'movie']);

    expect(collect.isSaved(user.id, 'audiobook', 'ab-1')).toBe(false);
    collect.save(user.id, makeItem());
    expect(collect.isSaved(user.id, 'audiobook', 'ab-1')).toBe(true);
    expect(collect.unsave(user.id, 'audiobook', 'ab-1')).toBe(true);
    expect(collect.isSaved(user.id, 'audiobook', 'ab-1')).toBe(false);
    expect(collect.unsave(user.id, 'audiobook', 'ab-1')).toBe(false);

    expect(() => collect.save(user.id, makeItem({ kind: 'podcast' }))).toThrow(
      UnknownCollectKindError,
    );
    db.close();
  });
});

describe('saved items routes: auth, CSRF, and validation', () => {
  it('rejects unauthenticated requests with 401 and missing/bad CSRF on mutations with 403', async () => {
    const h = await setup();

    expect((await h.app.inject({ method: 'GET', url: '/api/saved' })).statusCode).toBe(401);
    expect(
      (await h.app.inject({ method: 'PUT', url: '/api/saved', payload: makeItem() })).statusCode,
    ).toBe(401);
    expect(
      (await h.app.inject({ method: 'DELETE', url: '/api/saved/audiobook/ab-1' })).statusCode,
    ).toBe(401);

    const putNoCsrf = await h.app.inject({
      method: 'PUT',
      url: '/api/saved',
      headers: { cookie: h.alice.cookie },
      payload: makeItem(),
    });
    expect(putNoCsrf.statusCode).toBe(403);

    const putBadCsrf = await h.app.inject({
      method: 'PUT',
      url: '/api/saved',
      headers: { cookie: h.alice.cookie, [CSRF_HEADER_NAME]: 'wrong-token' },
      payload: makeItem(),
    });
    expect(putBadCsrf.statusCode).toBe(403);

    const delNoCsrf = await h.app.inject({
      method: 'DELETE',
      url: '/api/saved/audiobook/ab-1',
      headers: { cookie: h.alice.cookie },
    });
    expect(delNoCsrf.statusCode).toBe(403);

    const delBadCsrf = await h.app.inject({
      method: 'DELETE',
      url: '/api/saved/audiobook/ab-1',
      headers: { cookie: h.alice.cookie, [CSRF_HEADER_NAME]: 'wrong-token' },
    });
    expect(delBadCsrf.statusCode).toBe(403);
  });

  it('validates payloads strictly and returns 400 on unknown kinds', async () => {
    const h = await setup();

    for (const badPayload of [
      { ...makeItem(), extra: 'nope' },
      { ...makeItem(), title: '' },
      { ...makeItem(), kind: 'INVALID CAPS' },
      { ...makeItem(), itemId: '' },
      {},
    ]) {
      const res = await call(h, 'alice', 'PUT', '/api/saved', badPayload);
      expect(res.status).toBe(400);
    }

    const unknownKind = await call(h, 'alice', 'PUT', '/api/saved', makeItem({ kind: 'movie' }));
    expect(unknownKind.status).toBe(400);
    expect(unknownKind.body).toEqual({ error: 'Unknown collect kind' });
  });

  it('accepts every built-in saved item kind, including books, with the default configuration', async () => {
    const h = await setup();
    expect(SAVED_ITEM_KINDS).toContain('book');

    for (const kind of SAVED_ITEM_KINDS) {
      const itemId = kind === 'comic' || kind === 'podcast' ? 'abs:1' : '7';
      const res = await call(h, 'alice', 'PUT', '/api/saved', makeItem({ kind, itemId }));
      expect(res.status, kind).toBe(200);
    }

    const listed = await call(h, 'alice', 'GET', '/api/saved');
    expect(
      SavedItemsResponseSchema.parse(listed.body)
        .items.map((i) => i.kind)
        .sort(),
    ).toEqual([...SAVED_ITEM_KINDS].sort());
  });
});

describe('migration 068_book_bookmarks_to_saved_items', () => {
  it('moves bookmarks into saved items with thumb cover URLs and is safe to run twice', () => {
    const db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-mig',
      username: 'mig',
      email: null,
      thumb: null,
      role: 'user',
    });
    const insert = db.prepare(
      `INSERT INTO book_bookmarks (user_id, book_id, title, authors, has_cover, formats, created_at)
       VALUES (?, ?, ?, ?, ?, '[]', ?)`,
    );
    insert.run(user.id, 7, 'Dune', '["Frank Herbert"]', 1, '2026-01-02T00:00:00.000Z');
    insert.run(user.id, 8, 'Emma', '["Jane Austen"]', 0, '2026-01-01T00:00:00.000Z');

    const read = () =>
      db
        .prepare(
          'SELECT kind, item_id, title, authors, cover_url, created_at FROM saved_items WHERE user_id = ? ORDER BY item_id',
        )
        .all(user.id);
    const expected = [
      {
        kind: 'book',
        item_id: '7',
        title: 'Dune',
        authors: '["Frank Herbert"]',
        cover_url: '/api/books/7/cover?size=thumb',
        created_at: '2026-01-02T00:00:00.000Z',
      },
      {
        kind: 'book',
        item_id: '8',
        title: 'Emma',
        authors: '["Jane Austen"]',
        cover_url: null,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ];

    bookBookmarksMigration.up(db);
    expect(read()).toEqual(expected);
    expect(db.prepare('SELECT COUNT(*) AS n FROM book_bookmarks').get()).toEqual({ n: 0 });

    bookBookmarksMigration.up(db);
    expect(read()).toEqual(expected);
    db.close();
  });

  it('clamps over-limit and unreadable bookmarks so they stay listed by GET /api/saved', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await setup();
    const authors = ['a'.repeat(300), ...Array.from({ length: 24 }, (_, i) => `Author ${i}`)];
    const insert = h.db.prepare(
      `INSERT INTO book_bookmarks (user_id, book_id, title, authors, has_cover, formats, created_at)
       VALUES (?, ?, ?, ?, 0, '[]', ?)`,
    );
    insert.run(h.alice.user.id, 9, 't'.repeat(600), JSON.stringify(authors), '2026-01-02T00:00:00.000Z');
    insert.run(h.alice.user.id, 10, 'Broken', '{not-json', '2026-01-01T00:00:00.000Z');

    bookBookmarksMigration.up(h.db);

    const res = await call(h, 'alice', 'GET', '/api/saved');
    const items = SavedItemsResponseSchema.parse(res.body).items;
    expect(items.map((i) => i.itemId)).toEqual(['9', '10']);
    expect(items[0]?.title).toBe('t'.repeat(500));
    expect(items[0]?.authors).toEqual(['a'.repeat(200), ...authors.slice(1, 20)]);
    expect(items[1]?.authors).toEqual([]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

describe('saved items routes: save, re-save, list, unsave, isolation, and corrupt rows', () => {
  it('supports save + list round-trip, re-save moves item to top, and unsave removes or returns 404', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00.000Z'));

    const h = await setup();

    const empty = await call(h, 'alice', 'GET', '/api/saved');
    expect(empty.status).toBe(200);
    expect(SavedItemsResponseSchema.parse(empty.body)).toEqual({ items: [] });

    const firstSave = await call(h, 'alice', 'PUT', '/api/saved', makeItem({ itemId: 'ab-1', title: 'First' }));
    expect(firstSave.status).toBe(200);
    const afterFirst = SavedItemsResponseSchema.parse(firstSave.body);
    expect(afterFirst.items).toHaveLength(1);
    expect(afterFirst.items[0]).toMatchObject({
      kind: 'audiobook',
      itemId: 'ab-1',
      title: 'First',
      authors: ['Andy Weir'],
      coverUrl: '/api/audiobooks/ab-1/cover',
      savedAt: '2026-01-01T10:00:00.000Z',
    });

    vi.setSystemTime(new Date('2026-01-01T10:05:00.000Z'));
    const secondSave = await call(
      h,
      'alice',
      'PUT',
      '/api/saved',
      makeItem({ itemId: 'ab-2', title: 'Second', coverUrl: null }),
    );
    expect(secondSave.status).toBe(200);
    expect(SavedItemsResponseSchema.parse(secondSave.body).items.map((i) => i.itemId)).toEqual([
      'ab-2',
      'ab-1',
    ]);

    // Re-saving ab-1 refreshes created_at and moves it back to the top.
    vi.setSystemTime(new Date('2026-01-01T10:10:00.000Z'));
    const reSave = await call(
      h,
      'alice',
      'PUT',
      '/api/saved',
      makeItem({ itemId: 'ab-1', title: 'First (Updated)' }),
    );
    expect(reSave.status).toBe(200);
    const afterReSave = SavedItemsResponseSchema.parse(reSave.body);
    expect(afterReSave.items.map((i) => i.itemId)).toEqual(['ab-1', 'ab-2']);
    expect(afterReSave.items[0]).toMatchObject({
      itemId: 'ab-1',
      title: 'First (Updated)',
      savedAt: '2026-01-01T10:10:00.000Z',
    });

    const listed = await call(h, 'alice', 'GET', '/api/saved');
    expect(listed.status).toBe(200);
    expect(SavedItemsResponseSchema.parse(listed.body)).toEqual(afterReSave);

    const unsaved = await call(h, 'alice', 'DELETE', '/api/saved/audiobook/ab-1');
    expect(unsaved.status).toBe(200);
    expect(SavedItemsResponseSchema.parse(unsaved.body).items.map((i) => i.itemId)).toEqual([
      'ab-2',
    ]);

    const missing = await call(h, 'alice', 'DELETE', '/api/saved/audiobook/ab-1');
    expect(missing.status).toBe(404);
  });

  it('isolates saved items per user', async () => {
    const h = await setup();

    const alicePut = await call(h, 'alice', 'PUT', '/api/saved', makeItem({ itemId: 'ab-secret' }));
    expect(alicePut.status).toBe(200);

    const bobGet = await call(h, 'bob', 'GET', '/api/saved');
    expect(bobGet.status).toBe(200);
    expect(SavedItemsResponseSchema.parse(bobGet.body).items).toEqual([]);

    const bobDelete = await call(h, 'bob', 'DELETE', '/api/saved/audiobook/ab-secret');
    expect(bobDelete.status).toBe(404);

    const aliceGet = await call(h, 'alice', 'GET', '/api/saved');
    expect(SavedItemsResponseSchema.parse(aliceGet.body).items.map((i) => i.itemId)).toEqual([
      'ab-secret',
    ]);
  });

  it('handles corrupt authors JSON and corrupt rows safely without failing GET /api/saved', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await setup();

    h.db
      .prepare(
        "INSERT INTO saved_items (user_id, kind, item_id, title, authors, cover_url, created_at) VALUES (?, 'audiobook', 'bad-authors', 'Valid Title', '{not-json', NULL, '2026-01-01T10:00:00.000Z')",
      )
      .run(h.alice.user.id);
    h.db
      .prepare(
        "INSERT INTO saved_items (user_id, kind, item_id, title, authors, cover_url, created_at) VALUES (?, 'INVALID KIND', 'bad-row', 'Bad Kind', '[]', NULL, '2026-01-01T10:01:00.000Z')",
      )
      .run(h.alice.user.id);

    const res = await call(h, 'alice', 'GET', '/api/saved');
    expect(res.status).toBe(200);
    const parsed = SavedItemsResponseSchema.parse(res.body);
    expect(parsed.items).toEqual([
      {
        kind: 'audiobook',
        itemId: 'bad-authors',
        title: 'Valid Title',
        authors: [],
        coverUrl: null,
        savedAt: '2026-01-01T10:00:00.000Z',
      },
    ]);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

describe('registry end-to-end (invariant 7)', () => {
  it('supports a second registered kind with identical save, list, and unsave behaviour and no core change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-02-01T12:00:00.000Z'));

    const h = await setup({ collectKinds: ['audiobook', 'movie'] });

    const abPut = await call(
      h,
      'alice',
      'PUT',
      '/api/saved',
      makeItem({ kind: 'audiobook', itemId: 'ab-42', title: 'Dune' }),
    );
    expect(abPut.status).toBe(200);

    vi.setSystemTime(new Date('2026-02-01T12:01:00.000Z'));
    const moviePut = await call(
      h,
      'alice',
      'PUT',
      '/api/saved',
      makeItem({
        kind: 'movie',
        itemId: 'tmdb-438631',
        title: 'Dune: Part One',
        authors: ['Denis Villeneuve'],
        coverUrl: 'https://image.tmdb.org/t/p/w500/dune.jpg',
      }),
    );
    expect(moviePut.status).toBe(200);
    const listed = SavedItemsResponseSchema.parse(moviePut.body);
    expect(listed.items.map((i) => `${i.kind}:${i.itemId}`)).toEqual([
      'movie:tmdb-438631',
      'audiobook:ab-42',
    ]);

    // Still rejects kinds not in the configured set.
    const rejected = await call(h, 'alice', 'PUT', '/api/saved', makeItem({ kind: 'music' }));
    expect(rejected.status).toBe(400);
    expect(rejected.body).toEqual({ error: 'Unknown collect kind' });

    const unsaveMovie = await call(h, 'alice', 'DELETE', '/api/saved/movie/tmdb-438631');
    expect(unsaveMovie.status).toBe(200);
    expect(SavedItemsResponseSchema.parse(unsaveMovie.body).items.map((i) => i.kind)).toEqual([
      'audiobook',
    ]);

    const unsaveAb = await call(h, 'alice', 'DELETE', '/api/saved/audiobook/ab-42');
    expect(unsaveAb.status).toBe(200);
    expect(SavedItemsResponseSchema.parse(unsaveAb.body).items).toEqual([]);
  });
});
