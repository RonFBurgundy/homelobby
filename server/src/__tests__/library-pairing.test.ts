import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AudiobooksResponseSchema,
  BooksListResponseSchema,
  LibraryItemResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import {
  createAudiobookshelfClient,
  createCalibreWebClient,
} from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  type LibraryTitle,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';

const silent = { info: vi.fn(), warn: vi.fn() };

interface FixtureBook {
  readonly id: number;
  readonly title: string;
  readonly authors: readonly string[];
}

interface FixtureAudiobook {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function buildOpdsXml(books: readonly FixtureBook[]): string {
  const entries = books
    .map((book) => {
      const authorTags = book.authors
        .map((a) => `<author><name>${escapeXml(a)}</name></author>`)
        .join('');
      return `  <entry>
    <title>${escapeXml(book.title)}</title>
    <id>urn:uuid:book-${book.id}</id>
    <published>2024-01-01T00:00:00Z</published>
    ${authorTags}
    <summary>Summary for ${escapeXml(book.title)}</summary>
    <link rel="http://opds-spec.org/acquisition" href="/opds/download/${book.id}/epub/" type="application/epub+zip"/>
  </entry>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Calibre-Web New Books</title>
${entries}
</feed>`;
}

function createMockCalibreFetch(books: readonly FixtureBook[]): typeof fetch {
  return vi.fn<typeof fetch>(async () => {
    return new Response(buildOpdsXml(books), {
      status: 200,
      headers: { 'content-type': 'application/atom+xml' },
    });
  });
}

function createMockAbsFetch(audiobooks: readonly FixtureAudiobook[]): typeof fetch {
  return vi.fn<typeof fetch>(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/libraries')) {
      return new Response(
        JSON.stringify({ libraries: [{ id: 'lib-books-1', mediaType: 'book' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/api/libraries/lib-books-1/items')) {
      return new Response(
        JSON.stringify({
          results: audiobooks.map((ab) => ({
            id: ab.id,
            libraryId: 'lib-books-1',
            addedAt: 1700000000000,
            media: {
              duration: 36000,
              numChapters: 12,
              metadata: {
                title: ab.title,
                subtitle: null,
                authorName: ab.authors.join(', '),
                narratorName: 'Narrator',
                seriesName: null,
                publishedYear: '2024',
                description: 'Description',
                genres: ['Fiction'],
              },
            },
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('not found', { status: 404 });
  });
}

function fakeSource(
  id: string,
  format: string,
  titles: () => LibraryTitle[],
  configured = true,
): LibraryTitleSource {
  return {
    id,
    format,
    isConfigured: () => configured,
    async *listAllTitles() {
      for (const t of titles()) yield t;
    },
  };
}

function indexEntry(
  externalId: string,
  title: string,
  authors: readonly string[] = [],
): LibraryTitle {
  return {
    externalId,
    title,
    authors: [...authors],
    genres: [],
    coverUrl: null,
  };
}

describe('library pairing surfaced on /api/books and /api/audiobooks', () => {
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

  async function setup(opts: {
    readonly sources: readonly LibraryTitleSource[];
    readonly books: readonly FixtureBook[];
    readonly audiobooks: readonly FixtureAudiobook[];
    readonly denied?: readonly string[];
  }): Promise<{ readonly app: FastifyInstance; readonly cookie: string }> {
    db = openDatabase(':memory:');
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
      AUDIOBOOKSHELF_URL: 'http://192.168.1.11:13378',
      AUDIOBOOKSHELF_API_KEY: 'test-abs-token',
    });

    const user = upsertUser(db, {
      plexUserId: 'plex-pairing-user',
      username: 'reader',
      email: 'reader@example.com',
      thumb: null,
      role: 'user',
    });
    if (opts.denied) replaceUserDeniedFeatures(db, user.subject ?? '', opts.denied);
    const session = createSession(db, {
      userId: user.id,
      sessionSecret: config.sessionSecret,
      ttlDays: 7,
    });

    const registry = createLibraryTitleSourceRegistry([...opts.sources]);
    const indexService = createLibraryIndexService({ db, sources: registry, logger: silent });
    await indexService.refresh();

    const calibreWeb = createCalibreWebClient({
      config,
      fetchImpl: createMockCalibreFetch(opts.books),
    });
    const audiobookshelf = createAudiobookshelfClient({
      config,
      fetchImpl: createMockAbsFetch(opts.audiobooks),
    });

    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      integrations: createDefaultIntegrationRegistry(),
      libraryTitleSources: registry,
      calibreWeb,
      audiobookshelf,
    });

    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('sets hasAudiobook/hasEbook to true when both libraries contain the same title and author', async () => {
    const { app: a, cookie } = await setup({
      sources: [
        fakeSource('calibre-web', 'ebook', () => [
          indexEntry('1', 'Same Book', ['A']),
        ]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          indexEntry('ab-1', 'Same Book', ['A']),
        ]),
      ],
      books: [{ id: 1, title: 'Same Book', authors: ['A'] }],
      audiobooks: [{ id: 'ab-1', title: 'Same Book', authors: ['A'] }],
    });

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books).toHaveLength(1);
    expect(booksBody.books[0]?.hasAudiobook).toBe(true);

    const abRes = await a.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(abRes.statusCode).toBe(200);
    const abBody = AudiobooksResponseSchema.parse(abRes.json());
    expect(abBody.items).toHaveLength(1);
    expect(abBody.items[0]?.hasEbook).toBe(true);
  });

  it('sets hasAudiobook/hasEbook to false when a title exists only in one library', async () => {
    const { app: a, cookie } = await setup({
      sources: [
        fakeSource('calibre-web', 'ebook', () => [
          indexEntry('1', 'Ebook Only', ['Author E']),
        ]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          indexEntry('ab-1', 'Audio Only', ['Author A']),
        ]),
      ],
      books: [{ id: 1, title: 'Ebook Only', authors: ['Author E'] }],
      audiobooks: [{ id: 'ab-1', title: 'Audio Only', authors: ['Author A'] }],
    });

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books[0]?.hasAudiobook).toBe(false);

    const abRes = await a.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(abRes.statusCode).toBe(200);
    const abBody = AudiobooksResponseSchema.parse(abRes.json());
    expect(abBody.items[0]?.hasEbook).toBe(false);
  });

  it('returns false on author mismatch even when titles match (author-aware pairing)', async () => {
    const { app: a, cookie } = await setup({
      sources: [
        fakeSource('calibre-web', 'ebook', () => [
          indexEntry('1', 'The Reckoning', ['John Grisham']),
        ]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          indexEntry('ab-1', 'The Reckoning', ['Mary L. Trump']),
        ]),
      ],
      books: [{ id: 1, title: 'The Reckoning', authors: ['John Grisham'] }],
      audiobooks: [{ id: 'ab-1', title: 'The Reckoning', authors: ['Mary L. Trump'] }],
    });

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books[0]?.hasAudiobook).toBe(false);

    const abRes = await a.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(abRes.statusCode).toBe(200);
    const abBody = AudiobooksResponseSchema.parse(abRes.json());
    expect(abBody.items[0]?.hasEbook).toBe(false);
  });

  it('matches title-only when the index row has no author (empty-author rule)', async () => {
    const { app: a, cookie } = await setup({
      sources: [
        fakeSource('calibre-web', 'ebook', () => [
          indexEntry('1', 'Anonymous Classic', []),
        ]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          indexEntry('ab-1', 'Anonymous Classic', []),
        ]),
      ],
      books: [{ id: 1, title: 'Anonymous Classic', authors: ['Known Author'] }],
      audiobooks: [{ id: 'ab-1', title: 'Anonymous Classic', authors: ['Known Author'] }],
    });

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books[0]?.hasAudiobook).toBe(true);

    const abRes = await a.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(abRes.statusCode).toBe(200);
    const abBody = AudiobooksResponseSchema.parse(abRes.json());
    expect(abBody.items[0]?.hasEbook).toBe(true);
  });

  it('returns false without crashing when the index is empty (no sources configured)', async () => {
    const { app: a, cookie } = await setup({
      sources: [],
      books: [{ id: 1, title: 'Unindexed Ebook', authors: ['Author One'] }],
      audiobooks: [{ id: 'ab-1', title: 'Unindexed Audio', authors: ['Author Two'] }],
    });

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books[0]?.hasAudiobook).toBe(false);

    const abRes = await a.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(abRes.statusCode).toBe(200);
    const abBody = AudiobooksResponseSchema.parse(abRes.json());
    expect(abBody.items[0]?.hasEbook).toBe(false);
  });

  it('always includes the pairing boolean field on every item (no undefined values)', async () => {
    const { app: a, cookie } = await setup({
      sources: [
        fakeSource('calibre-web', 'ebook', () => [
          indexEntry('1', 'Paired Title', ['Shared Author']),
          indexEntry('2', 'Only Ebook', ['Ebook Author']),
        ]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          indexEntry('ab-1', 'Paired Title', ['Shared Author']),
          indexEntry('ab-2', 'Only Audio', ['Audio Author']),
        ]),
      ],
      books: [
        { id: 1, title: 'Paired Title', authors: ['Shared Author'] },
        { id: 2, title: 'Only Ebook', authors: ['Ebook Author'] },
      ],
      audiobooks: [
        { id: 'ab-1', title: 'Paired Title', authors: ['Shared Author'] },
        { id: 'ab-2', title: 'Only Audio', authors: ['Audio Author'] },
      ],
    });

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books.map((b) => [b.title, b.hasAudiobook])).toEqual([
      ['Paired Title', true],
      ['Only Ebook', false],
    ]);
    for (const book of booksBody.books) {
      expect(typeof book.hasAudiobook).toBe('boolean');
    }

    const abRes = await a.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(abRes.statusCode).toBe(200);
    const abBody = AudiobooksResponseSchema.parse(abRes.json());
    expect(
      Object.fromEntries(abBody.items.map((item) => [item.title, item.hasEbook])),
    ).toEqual({
      'Paired Title': true,
      'Only Audio': false,
    });
    for (const item of abBody.items) {
      expect(typeof item.hasEbook).toBe('boolean');
    }
  });

  it('attaches libraryMatches with externalIds from other formats only', async () => {
    const { app: a, cookie } = await setup({
      sources: [
        fakeSource('calibre-web', 'ebook', () => [indexEntry('1', 'Cross Format Book', ['Author X'])]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          indexEntry('ab-77', 'Cross Format Book', ['Author X']),
        ]),
      ],
      books: [{ id: 1, title: 'Cross Format Book', authors: ['Author X'] }],
      audiobooks: [{ id: 'ab-77', title: 'Cross Format Book', authors: ['Author X'] }],
    });

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books[0]?.libraryMatches).toEqual([
      {
        format: 'audiobook',
        sourceId: 'audiobookshelf',
        externalId: 'ab-77',
        title: 'Cross Format Book',
      },
    ]);

    const abRes = await a.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(abRes.statusCode).toBe(200);
    const abBody = AudiobooksResponseSchema.parse(abRes.json());
    expect(abBody.items[0]?.libraryMatches).toEqual([
      { format: 'ebook', sourceId: 'calibre-web', externalId: '1', title: 'Cross Format Book' },
    ]);
  });

  it.each([
    ['nothing', [], ['audiobook', 'comic', 'ebook', 'music']],
    ['music_library', ['music_library'], ['audiobook', 'comic', 'ebook']],
    ['audiobooks', ['audiobooks'], ['comic', 'ebook', 'music']],
  ])('names only visible formats to a user denied %s', async (_name, denied, visible) => {
    const sources = ['ebook', 'audiobook', 'comic', 'music'].map((format) =>
      fakeSource(
        { ebook: 'calibre-web', audiobook: 'audiobookshelf' }[format] ?? `fake-${format}`,
        format,
        () => [indexEntry(format === 'audiobook' ? 'ab-1' : '1', 'Same Name', ['Ann Author'])],
      ),
    );
    const { app: a, cookie } = await setup({
      sources,
      books: [{ id: 1, title: 'Same Name', authors: ['Ann Author'] }],
      audiobooks: [{ id: 'ab-1', title: 'Same Name', authors: ['Ann Author'] }],
      denied,
    });
    const get = (url: string) => a.inject({ method: 'GET', url, headers: { cookie } });
    const others = (own: string) => visible.filter((f) => f !== own);
    const formats = (matches: readonly { format: string }[] | undefined) =>
      matches?.map((m) => m.format).sort();

    const book = BooksListResponseSchema.parse((await get('/api/books')).json()).books[0];
    expect(formats(book?.libraryMatches)).toEqual(others('ebook'));
    expect(book?.hasAudiobook).toBe(visible.includes('audiobook'));

    const item = LibraryItemResponseSchema.parse(
      (await get('/api/library/items/calibre-web/1')).json(),
    );
    expect(item.format).toBe('ebook');
    expect(formats(item.item.libraryMatches)).toEqual(others('ebook'));
    expect(item.format === 'ebook' && item.item.hasAudiobook).toBe(visible.includes('audiobook'));

    if (visible.includes('audiobook')) {
      const audio = AudiobooksResponseSchema.parse((await get('/api/audiobooks')).json()).items[0];
      expect(formats(audio?.libraryMatches)).toEqual(others('audiobook'));
      expect(audio?.hasEbook).toBe(true);
    }
  });

  it('surfaces matches from any registered LibraryTitleSource (integration-agnostic)', async () => {
    const { app: a, cookie } = await setup({
      sources: [
        fakeSource('calibre-web', 'ebook', () => [indexEntry('1', 'Saga', ['Brian K. Vaughan'])]),
        fakeSource('fake-comics', 'comic', () => [
          indexEntry('comic-55', 'Saga', ['Brian K. Vaughan']),
        ]),
      ],
      books: [{ id: 1, title: 'Saga', authors: ['Brian K. Vaughan'] }],
      audiobooks: [],
    });

    const formatsRes = await a.inject({
      method: 'POST',
      url: '/api/library/formats',
      headers: { cookie },
      payload: { items: [{ title: 'Saga', authors: ['Brian K. Vaughan'] }] },
    });
    expect(formatsRes.statusCode).toBe(200);
    const formatsBody = formatsRes.json() as { itemMatches: unknown[][] };
    expect(formatsBody.itemMatches).toEqual([
      [
        { format: 'comic', sourceId: 'fake-comics', externalId: 'comic-55', title: 'Saga' },
        { format: 'ebook', sourceId: 'calibre-web', externalId: '1', title: 'Saga' },
      ],
    ]);

    const booksRes = await a.inject({
      method: 'GET',
      url: '/api/books',
      headers: { cookie },
    });
    expect(booksRes.statusCode).toBe(200);
    const booksBody = BooksListResponseSchema.parse(booksRes.json());
    expect(booksBody.books[0]?.libraryMatches).toEqual([
      { format: 'comic', sourceId: 'fake-comics', externalId: 'comic-55', title: 'Saga' },
    ]);
  });
});
