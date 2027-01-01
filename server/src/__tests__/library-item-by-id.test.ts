import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { BookItemSchema, LibraryItemResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, subjectFor, upsertUser } from '../db/index.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import { createAudiobookshelfClient, createCalibreWebClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createLibraryIndexService,
  createLibraryItemResolverRegistry,
  createLibraryTitleSourceRegistry,
  type LibraryItemResolver,
  type LibraryTitle,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';

const silent = { info: vi.fn(), warn: vi.fn() };

interface FixtureBook {
  readonly id: number;
  readonly title: string;
  readonly authors: readonly string[];
}

function esc(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function opds(books: readonly FixtureBook[]): string {
  const entries = books
    .map(
      (b) => `<entry><title>${esc(b.title)}</title><id>urn:uuid:book-${b.id}</id>
<published>2024-01-01T00:00:00Z</published>
${b.authors.map((a) => `<author><name>${esc(a)}</name></author>`).join('')}
<summary>Summary</summary>
<link rel="http://opds-spec.org/acquisition" href="/opds/download/${b.id}/epub/" type="application/epub+zip"/></entry>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>x</title>${entries}</feed>`;
}

/** Search results by exact query; any other request returns an empty feed. */
function calibreFetch(byQuery: Record<string, readonly FixtureBook[]>): {
  readonly fetchImpl: typeof fetch;
  readonly queries: string[];
} {
  const queries: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const q = url.searchParams.get('query') ?? '';
    queries.push(q);
    return new Response(opds(byQuery[q] ?? []), {
      status: 200,
      headers: { 'content-type': 'application/atom+xml' },
    });
  });
  return { fetchImpl, queries };
}

function absFetch(items: Record<string, { title: string; authors: string; mediaType?: string }>): typeof fetch {
  return vi.fn<typeof fetch>(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    const match = /\/api\/items\/([^/?]+)\?expanded=1$/.exec(url);
    const id = match?.[1];
    const found = id ? items[id] : undefined;
    if (!id || !found) return new Response('not found', { status: 404 });
    return new Response(
      JSON.stringify({
        id,
        libraryId: 'lib-1',
        mediaType: found.mediaType ?? 'book',
        addedAt: 1700000000000,
        media: {
          duration: 3600,
          metadata: { title: found.title, authorName: found.authors, narratorName: 'N', genres: [] },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
}

function titleSource(id: string, format: string, titles: LibraryTitle[]): LibraryTitleSource {
  return {
    id,
    format,
    isConfigured: () => true,
    async *listAllTitles() {
      for (const t of titles) yield t;
    },
  };
}

const entry = (externalId: string, title: string, authors: string[]): LibraryTitle => ({
  externalId,
  title,
  authors,
  genres: [],
  coverUrl: null,
});

describe('GET /api/library/items/:sourceId/:externalId', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(opts: {
    readonly sources: readonly LibraryTitleSource[];
    readonly calibre?: Record<string, readonly FixtureBook[]>;
    readonly abs?: Record<string, { title: string; authors: string; mediaType?: string }>;
    readonly resolvers?: readonly LibraryItemResolver[];
    readonly deniedFeatures?: readonly string[];
  }): Promise<{
    readonly app: FastifyInstance;
    readonly db: Database.Database;
    readonly cookie: string;
    readonly queries: string[];
  }> {
    db = openDatabase(':memory:');
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
      AUDIOBOOKSHELF_URL: 'http://192.168.1.11:13378',
      AUDIOBOOKSHELF_API_KEY: 'test-abs-token',
    });
    const user = upsertUser(db, {
      plexUserId: 'plex-item-user',
      username: 'reader',
      email: 'reader@example.com',
      thumb: null,
      role: 'user',
    });
    // The feature service loads denials at startup, so they must exist before buildApp.
    if (opts.deniedFeatures) replaceUserDeniedFeatures(db, subjectFor('plex', 'plex-item-user'), opts.deniedFeatures);
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const sources = createLibraryTitleSourceRegistry([...opts.sources]);
    await createLibraryIndexService({ db, sources, logger: silent }).refresh();

    const calibre = calibreFetch(opts.calibre ?? {});
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      integrations: createDefaultIntegrationRegistry(),
      libraryTitleSources: sources,
      calibreWeb: createCalibreWebClient({ config, fetchImpl: calibre.fetchImpl }),
      audiobookshelf: createAudiobookshelfClient({ config, fetchImpl: absFetch(opts.abs ?? {}) }),
      ...(opts.resolvers ? { libraryItemResolvers: opts.resolvers } : {}),
    });
    return { app, db, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, queries: calibre.queries };
  }

  const pairedSources = (ebookTitle = 'Same Book'): LibraryTitleSource[] => [
    titleSource('calibre-web', 'ebook', [entry('1', ebookTitle, ['A'])]),
    titleSource('audiobookshelf', 'audiobook', [entry('ab-1', 'Same Book', ['A'])]),
  ];

  it('returns an ebook found through its indexed title, paired with the audiobook', async () => {
    const h = await setup({
      sources: pairedSources(),
      calibre: { 'Same Book': [{ id: 1, title: 'Same Book', authors: ['A'] }] },
    });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/calibre-web/1',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = LibraryItemResponseSchema.parse(res.json());
    expect(body.format).toBe('ebook');
    if (body.format !== 'ebook') throw new Error('unreachable');
    expect(body.item.id).toBe(1);
    expect(body.item.hasAudiobook).toBe(true);
    expect(body.item.libraryMatches).toEqual([
      expect.objectContaining({ format: 'audiobook', sourceId: 'audiobookshelf', externalId: 'ab-1' }),
    ]);
  });

  it('serves an ebook beyond the first search page from its stored record without upstream calls', async () => {
    const stored = {
      id: 500,
      title: 'Deep Catalogue Book',
      authors: ['A'],
      summary: 'Stored summary',
      published: null,
      categories: [],
      hasCover: false,
      formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    };
    const h = await setup({
      sources: [
        titleSource('calibre-web', 'ebook', [
          { ...entry('500', 'Deep Catalogue Book', ['A']), record: stored },
        ]),
      ],
      // Searching returns only unrelated books, as when the target is past the first OPDS page.
      calibre: { 'Deep Catalogue Book': [{ id: 1, title: 'Other', authors: ['B'] }] },
    });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/calibre-web/500',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = LibraryItemResponseSchema.parse(res.json());
    if (body.format !== 'ebook') throw new Error('unreachable');
    expect(body.item.id).toBe(500);
    expect(body.item.summary).toBe('Stored summary');
    expect(body.item.formats).toHaveLength(1);
    expect(h.queries).toEqual([]);
  });

  it('falls back to the title search when no record is stored or the stored one is invalid', async () => {
    const h = await setup({
      sources: [
        titleSource('calibre-web', 'ebook', [
          { ...entry('1', 'Same Book', ['A']), record: { not: 'a book' } },
        ]),
      ],
      calibre: { 'Same Book': [{ id: 1, title: 'Same Book', authors: ['A'] }] },
    });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/calibre-web/1',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(h.queries).toEqual(['Same Book']);
  });

  it('round-trips a fake second source whose resolver reads the stored record', async () => {
    let recordFor: (s: string, e: string) => unknown = () => null;
    const fake: LibraryItemResolver = {
      sourceId: 'fake-comics',
      format: 'ebook',
      isConfigured: () => true,
      fetchById: async (externalId) => {
        const parsed = BookItemSchema.safeParse(recordFor('fake-comics', externalId));
        return parsed.success ? { format: 'ebook', sourceId: 'fake-comics', item: parsed.data } : null;
      },
    };
    const comic = {
      id: 7,
      title: 'Comic Issue',
      authors: ['Artist'],
      summary: '',
      published: null,
      categories: [],
      hasCover: false,
      formats: [],
    };
    const h = await setup({
      sources: [titleSource('fake-comics', 'ebook', [{ ...entry('7', 'Comic Issue', ['Artist']), record: comic }])],
      resolvers: [fake],
    });
    recordFor = (sourceId, externalId) => {
      const row = h.db
        .prepare<[string, string], { record: string }>(
          'SELECT record FROM library_item_records WHERE source_id = ? AND external_id = ?',
        )
        .get(sourceId, externalId);
      return row ? (JSON.parse(row.record) as unknown) : null;
    };
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/fake-comics/7',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(LibraryItemResponseSchema.parse(res.json()).item.title).toBe('Comic Issue');
  });

  it('gives a fetched ebook the indexed series, as the books list does', async () => {
    const h = await setup({
      sources: [
        titleSource('calibre-web', 'ebook', [
          { ...entry('1', 'Same Book', ['A']), seriesName: 'Children of Time', seriesPosition: 1 },
        ]),
      ],
      calibre: { 'Same Book': [{ id: 1, title: 'Same Book', authors: ['A'] }] },
    });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/calibre-web/1',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = LibraryItemResponseSchema.parse(res.json());
    if (body.format !== 'ebook') throw new Error('unreachable');
    expect(body.item.seriesName).toBe('Children of Time');
    expect(body.item.seriesPosition).toBe(1);
  });

  it('adds the indexed series for a fake second ebook integration too', async () => {
    const book = {
      id: 7,
      title: 'Fake Book',
      authors: ['A'],
      summary: '',
      published: null,
      categories: [],
      hasCover: false,
      formats: [],
    };
    const fake: LibraryItemResolver = {
      sourceId: 'fake-ebooks',
      format: 'ebook',
      isConfigured: () => true,
      fetchById: async () => ({ format: 'ebook', sourceId: 'fake-ebooks', item: book }),
    };
    const h = await setup({
      sources: [
        titleSource('fake-ebooks', 'ebook', [
          { ...entry('7', 'Fake Book', ['A']), seriesName: 'Fake Saga', seriesPosition: 2 },
        ]),
      ],
      resolvers: [fake],
    });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/fake-ebooks/7',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = LibraryItemResponseSchema.parse(res.json());
    if (body.format !== 'ebook') throw new Error('unreachable');
    expect(body.item.seriesName).toBe('Fake Saga');
    expect(body.item.seriesPosition).toBe(2);
  });

  it('retries with the subtitle-trimmed title when the full title misses', async () => {
    const h = await setup({
      sources: [
        titleSource('calibre-web', 'ebook', [entry('1', 'Same Book: A Subtitle', ['A'])]),
      ],
      calibre: { 'Same Book': [{ id: 1, title: 'Same Book: A Subtitle', authors: ['A'] }] },
    });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/calibre-web/1',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(h.queries).toEqual(['Same Book: A Subtitle', 'Same Book']);
  });

  it('returns an audiobook by id, enriched with the ebook match', async () => {
    const h = await setup({
      sources: pairedSources(),
      abs: { 'ab-1': { title: 'Same Book', authors: 'A' } },
    });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/audiobookshelf/ab-1',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = LibraryItemResponseSchema.parse(res.json());
    expect(body.format).toBe('audiobook');
    if (body.format !== 'audiobook') throw new Error('unreachable');
    expect(body.item.id).toBe('ab-1');
    expect(body.item.hasEbook).toBe(true);
    expect(body.item.libraryMatches).toEqual([
      expect.objectContaining({ format: 'ebook', sourceId: 'calibre-web', externalId: '1' }),
    ]);
  });

  it('rejects malformed external ids with 400', async () => {
    const h = await setup({ sources: pairedSources() });
    for (const url of [
      '/api/library/items/audiobookshelf/a%20b',
      '/api/library/items/audiobookshelf/a%2Fb',
    ]) {
      const res = await h.app.inject({ method: 'GET', url, headers: { cookie: h.cookie } });
      expect(res.statusCode, url).toBe(400);
    }
  });

  it('returns 404 for unknown sources, missing items, non-book items and unindexed ebooks', async () => {
    const h = await setup({
      sources: pairedSources(),
      abs: { pod: { title: 'Podcast', authors: 'P', mediaType: 'podcast' } },
    });
    for (const url of [
      '/api/library/items/nope/1',
      '/api/library/items/audiobookshelf/missing',
      '/api/library/items/audiobookshelf/pod',
      '/api/library/items/calibre-web/999',
    ]) {
      const res = await h.app.inject({ method: 'GET', url, headers: { cookie: h.cookie } });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it('returns 401 without a session', async () => {
    const h = await setup({ sources: pairedSources() });
    const res = await h.app.inject({ method: 'GET', url: '/api/library/items/audiobookshelf/ab-1' });
    expect(res.statusCode).toBe(401);
  });

  it('returns 403 when the user is denied the audiobooks feature, but still allows ebooks', async () => {
    const h = await setup({
      sources: pairedSources(),
      calibre: { 'Same Book': [{ id: 1, title: 'Same Book', authors: ['A'] }] },
      abs: { 'ab-1': { title: 'Same Book', authors: 'A' } },
      deniedFeatures: ['audiobooks'],
    });
    const denied = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/audiobookshelf/ab-1',
      headers: { cookie: h.cookie },
    });
    expect(denied.statusCode).toBe(403);
    const allowed = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/calibre-web/1',
      headers: { cookie: h.cookie },
    });
    expect(allowed.statusCode).toBe(200);
  });

  it('serves items from a fake second integration registered through the registry', async () => {
    const fake: LibraryItemResolver = {
      sourceId: 'fake-comics',
      format: 'ebook',
      isConfigured: () => true,
      fetchById: async (externalId) => ({
        format: 'ebook',
        sourceId: 'fake-comics',
        item: {
          id: Number(externalId),
          title: 'Comic Issue',
          authors: ['Artist'],
          summary: '',
          published: null,
          categories: [],
          hasCover: false,
          formats: [],
        },
      }),
    };
    const h = await setup({ sources: [], resolvers: [fake] });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/fake-comics/7',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = LibraryItemResponseSchema.parse(res.json());
    expect(body.sourceId).toBe('fake-comics');
    expect(body.item.title).toBe('Comic Issue');
  });

  it('maps upstream failures to a generic 502', async () => {
    const failing: LibraryItemResolver = {
      sourceId: 'flaky',
      format: 'ebook',
      isConfigured: () => true,
      fetchById: async () => {
        throw new Error('connect ECONNREFUSED http://10.0.0.1:1234');
      },
    };
    const h = await setup({ sources: [], resolvers: [failing] });
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/library/items/flaky/1',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain('10.0.0.1');
  });
});

describe('library item resolver registry', () => {
  const resolver = (sourceId: string): LibraryItemResolver => ({
    sourceId,
    format: 'ebook',
    isConfigured: () => true,
    fetchById: async () => null,
  });

  it('rejects invalid and duplicate source ids', () => {
    const registry = createLibraryItemResolverRegistry([resolver('a-b')]);
    expect(() => registry.register(resolver('a-b'))).toThrow(/Duplicate/);
    expect(() => registry.register(resolver('Bad Id'))).toThrow(/Invalid/);
    expect(registry.get('a-b')?.sourceId).toBe('a-b');
    expect(registry.list()).toHaveLength(1);
  });
});
