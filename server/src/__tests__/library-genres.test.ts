import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  LibraryFormatsResponseSchema,
  LibraryGenreItemsResponseSchema,
  LibraryGenresResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { resetCorruptValueWarnings } from '../db/corruptData.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import type { AudiobookshelfClient, BookLibraryProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createAudiobookshelfTitleSource,
  createCalibreWebTitleSource,
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  type LibraryTitle,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';

const silent = { info: vi.fn(), warn: vi.fn() };

function fakeSource(
  id: string,
  format: string,
  titles: () => LibraryTitle[] | Promise<LibraryTitle[]>,
  configured = true,
): LibraryTitleSource {
  return {
    id,
    format,
    isConfigured: () => configured,
    async *listAllTitles() {
      for (const t of await titles()) yield t;
    },
  };
}

function item(
  externalId: string,
  title: string,
  opts: {
    readonly authors?: string[];
    readonly genres?: string[];
    readonly coverUrl?: string | null;
  } = {},
): LibraryTitle {
  return {
    externalId,
    title,
    authors: opts.authors ?? ['A. Author'],
    genres: opts.genres ?? [],
    coverUrl: opts.coverUrl ?? null,
  };
}

describe('library genre index', () => {
  it('populates genres and covers on refresh and serves listGenres / itemsForGenre', async () => {
    const db = openDatabase(':memory:');
    try {
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([
          fakeSource('calibre-web', 'ebook', () => [
            item('1', 'Dune', {
              authors: ['Frank Herbert'],
              genres: ['Sci-Fi'],
              coverUrl: '/api/books/1/cover',
            }),
            item('2', 'The Hobbit', {
              authors: ['J.R.R. Tolkien'],
              genres: ['Fantasy'],
              coverUrl: null,
            }),
          ]),
          fakeSource('audiobookshelf', 'audiobook', () => [
            item('ab-1', 'Project Hail Mary', {
              authors: ['Andy Weir'],
              genres: ['Sci-Fi'],
              coverUrl: '/api/audiobooks/ab-1/cover',
            }),
          ]),
        ]),
        logger: silent,
      });

      await service.refresh();

      expect(service.listGenres()).toEqual([
        { name: 'Fantasy', itemCount: 1, format: 'ebook' },
        { name: 'Sci-Fi', itemCount: 1, format: 'audiobook' },
        { name: 'Sci-Fi', itemCount: 1, format: 'ebook' },
      ]);

      expect(service.itemsForGenre('Sci-Fi')).toEqual([
        {
          externalId: '1',
          title: 'Dune',
          authors: ['Frank Herbert'],
          coverUrl: '/api/books/1/cover',
          format: 'ebook',
        },
        {
          externalId: 'ab-1',
          title: 'Project Hail Mary',
          authors: ['Andy Weir'],
          coverUrl: '/api/audiobooks/ab-1/cover',
          format: 'audiobook',
        },
      ]);

      expect(service.itemsForGenre('Fantasy')).toEqual([
        {
          externalId: '2',
          title: 'The Hobbit',
          authors: ['J.R.R. Tolkien'],
          coverUrl: null,
          format: 'ebook',
        },
      ]);
    } finally {
      db.close();
    }
  });

  it('groups genres case-insensitively, dedupes per item, and skips empty genres', async () => {
    const db = openDatabase(':memory:');
    try {
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([
          fakeSource('calibre-web', 'ebook', () => [
            item('1', 'Dune', {
              authors: ['Frank Herbert'],
              genres: ['Sci-Fi', 'sci-fi', '  Sci-Fi  ', '', '   '],
              coverUrl: '/api/books/1/cover',
            }),
            item('2', 'Neuromancer', {
              authors: ['William Gibson'],
              genres: ['sci-fi', ''],
              coverUrl: '/api/books/2/cover',
            }),
            item('3', 'Untagged Book', {
              authors: ['Anon'],
              genres: ['', '   '],
            }),
          ]),
        ]),
        logger: silent,
      });

      await service.refresh();

      const genres = service.listGenres();
      expect(genres).toHaveLength(1);
      expect(genres[0]).toEqual({
        name: 'Sci-Fi',
        itemCount: 2,
        format: 'ebook',
      });

      const items = service.itemsForGenre('sci-fi');
      expect(items.map((x) => x.title)).toEqual(['Dune', 'Neuromancer']);
      expect(service.itemsForGenre('SCI-FI').map((x) => x.title)).toEqual(['Dune', 'Neuromancer']);
    } finally {
      db.close();
    }
  });

  it('lists an item in two genres under both genres', async () => {
    const db = openDatabase(':memory:');
    try {
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([
          fakeSource('calibre-web', 'ebook', () => [
            item('42', 'Gideon the Ninth', {
              authors: ['Tamsyn Muir'],
              genres: ['Sci-Fi', 'Fantasy'],
              coverUrl: '/api/books/42/cover',
            }),
          ]),
        ]),
        logger: silent,
      });

      await service.refresh();

      expect(service.listGenres()).toEqual([
        { name: 'Fantasy', itemCount: 1, format: 'ebook' },
        { name: 'Sci-Fi', itemCount: 1, format: 'ebook' },
      ]);
      expect(service.itemsForGenre('Fantasy').map((x) => x.externalId)).toEqual(['42']);
      expect(service.itemsForGenre('Sci-Fi').map((x) => x.externalId)).toEqual(['42']);
    } finally {
      db.close();
    }
  });

  it('replaces genre rows wholesale on refresh and clears them when a source becomes unconfigured', async () => {
    const db = openDatabase(':memory:');
    try {
      let configured = true;
      let titles = [
        item('1', 'Old Book', { genres: ['Mystery'] }),
      ];
      const source: LibraryTitleSource = {
        id: 'calibre-web',
        format: 'ebook',
        isConfigured: () => configured,
        async *listAllTitles() {
          for (const t of titles) yield t;
        },
      };
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([source]),
        logger: silent,
      });

      await service.refresh();
      expect(service.listGenres()).toEqual([{ name: 'Mystery', itemCount: 1, format: 'ebook' }]);

      titles = [item('2', 'New Book', { genres: ['History'] })];
      await service.refresh();
      expect(service.listGenres()).toEqual([{ name: 'History', itemCount: 1, format: 'ebook' }]);
      expect(service.itemsForGenre('Mystery')).toEqual([]);

      configured = false;
      await service.refresh();
      expect(service.listGenres()).toEqual([]);
      expect(service.itemsForGenre('History')).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('handles corrupt authors JSON defensively when reading genre items', async () => {
    const db = openDatabase(':memory:');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    resetCorruptValueWarnings();
    try {
      db.prepare(
        `INSERT INTO library_genre_index
           (source_id, format, genre, external_id, title, authors, cover_url, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        'calibre-web',
        'ebook',
        'Classics',
        '99',
        'Corrupt Authors Book',
        '{not valid json',
        null,
        '2026-01-01T00:00:00.000Z',
      );
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([]),
        logger: silent,
      });
      expect(service.itemsForGenre('Classics')).toEqual([
        {
          externalId: '99',
          title: 'Corrupt Authors Book',
          authors: [],
          coverUrl: null,
          format: 'ebook',
        },
      ]);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
      db.close();
    }
  });
});

describe('real source adapters emit genres and coverUrl', () => {
  async function drain(source: LibraryTitleSource): Promise<LibraryTitle[]> {
    const out: LibraryTitle[] = [];
    for await (const x of source.listAllTitles()) out.push(x);
    return out;
  }

  it('Calibre-Web source yields categories as genres and proxy cover URL when hasCover is true', async () => {
    const listBooks = vi.fn(async () => ({
      configured: true,
      feed: 'all' as const,
      query: '',
      books: [
        {
          id: 7,
          title: 'With Cover',
          authors: ['Author A'],
          summary: '',
          published: null,
          categories: ['Sci-Fi', 'Space Opera'],
          hasCover: true,
          formats: [],
        },
        {
          id: 8,
          title: 'No Cover',
          authors: ['Author B'],
          summary: '',
          published: null,
          categories: ['Biography'],
          hasCover: false,
          formats: [],
        },
      ],
      hasMore: false,
      nextOffset: null,
    }));
    const provider = { isConfigured: true, listBooks } as unknown as BookLibraryProvider;
    const titles = await drain(createCalibreWebTitleSource(provider));
    expect(titles).toEqual([
      {
        externalId: '7',
        title: 'With Cover',
        authors: ['Author A'],
        genres: ['Sci-Fi', 'Space Opera'],
        coverUrl: '/api/books/7/cover',
        seriesName: null,
        record: expect.objectContaining({ id: 7, title: 'With Cover' }),
      },
      {
        externalId: '8',
        title: 'No Cover',
        authors: ['Author B'],
        genres: ['Biography'],
        coverUrl: null,
        seriesName: null,
        record: expect.objectContaining({ id: 8, title: 'No Cover' }),
      },
    ]);
  });

  it('Audiobookshelf source yields item genres and coverUrl', async () => {
    const listItemsPage = vi.fn(async () => ({
      configured: true,
      items: [
        {
          id: 'li-1',
          libraryId: 'lib-1',
          title: 'Listening Book',
          subtitle: null,
          authors: ['Narrated Author'],
          narrators: [],
          seriesName: null,
          publishedYear: null,
          description: null,
          genres: ['Fantasy', 'Adventure'],
          durationSeconds: 3600,
          numChapters: 10,
          addedAt: null,
          coverUrl: '/api/audiobooks/li-1/cover',
          downloadUrl: '/api/audiobooks/li-1/download',
        },
      ],
      hasMore: false,
    }));
    const abs = { isConfigured: () => true, listItemsPage } as unknown as AudiobookshelfClient;
    const titles = await drain(createAudiobookshelfTitleSource(abs));
    expect(titles).toEqual([
      {
        externalId: 'li-1',
        title: 'Listening Book',
        authors: ['Narrated Author'],
        genres: ['Fantasy', 'Adventure'],
        coverUrl: '/api/audiobooks/li-1/cover',
        seriesName: null,
        record: expect.objectContaining({ id: 'li-1', title: 'Listening Book' }),
      },
    ]);
  });
});

describe('GET /api/library/genres and GET /api/library/genres/:genre', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(sources: LibraryTitleSource[], denied: readonly string[] = []) {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-genre-user',
      username: 'genre-reader',
      email: 'genre@example.com',
      thumb: null,
      role: 'user',
    });
    if (denied.length > 0) replaceUserDeniedFeatures(db, user.subject ?? '', denied);
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const registry = createLibraryTitleSourceRegistry(sources);

    // Populate the in-memory SQLite index directly via refresh so tests run deterministically
    // without background worker timers.
    const indexService = createLibraryIndexService({ db, sources: registry, logger: silent });
    await indexService.refresh();

    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      integrations: createDefaultIntegrationRegistry(),
      libraryTitleSources: registry,
    });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('requires authentication on both genre endpoints', async () => {
    const { app: a } = await setup([]);
    expect((await a.inject({ method: 'GET', url: '/api/library/genres' })).statusCode).toBe(401);
    expect((await a.inject({ method: 'GET', url: '/api/library/genres/Sci-Fi' })).statusCode).toBe(401);
  });

  it('returns genres list and items per genre matching shared schemas', async () => {
    const { app: a, cookie } = await setup([
      fakeSource('calibre-web', 'ebook', () => [
        item('1', 'Dune', {
          authors: ['Frank Herbert'],
          genres: ['Science Fiction', 'Classic'],
          coverUrl: '/api/books/1/cover',
        }),
        item('2', 'Hyperion', {
          authors: ['Dan Simmons'],
          genres: ['science fiction'],
          coverUrl: null,
        }),
      ]),
      fakeSource('audiobookshelf', 'audiobook', () => [
        item('ab-9', 'Foundation', {
          authors: ['Isaac Asimov'],
          genres: ['Science Fiction'],
          coverUrl: '/api/audiobooks/ab-9/cover',
        }),
      ]),
    ]);

    const listRes = await a.inject({
      method: 'GET',
      url: '/api/library/genres',
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = LibraryGenresResponseSchema.parse(listRes.json());
    expect(listBody.genres).toEqual([
      { name: 'Classic', itemCount: 1, format: 'ebook' },
      { name: 'Science Fiction', itemCount: 1, format: 'audiobook' },
      { name: 'Science Fiction', itemCount: 2, format: 'ebook' },
    ]);

    const itemsRes = await a.inject({
      method: 'GET',
      url: '/api/library/genres/Science%20Fiction',
      headers: { cookie },
    });
    expect(itemsRes.statusCode).toBe(200);
    const itemsBody = LibraryGenreItemsResponseSchema.parse(itemsRes.json());
    expect(itemsBody).toEqual({
      genre: 'Science Fiction',
      items: [
        {
          externalId: '1',
          title: 'Dune',
          authors: ['Frank Herbert'],
          coverUrl: '/api/books/1/cover',
          format: 'ebook',
        },
        {
          externalId: 'ab-9',
          title: 'Foundation',
          authors: ['Isaac Asimov'],
          coverUrl: '/api/audiobooks/ab-9/cover',
          format: 'audiobook',
        },
        {
          externalId: '2',
          title: 'Hyperion',
          authors: ['Dan Simmons'],
          coverUrl: null,
          format: 'ebook',
        },
      ],
    });
  });

  const everyFormat = (): LibraryTitleSource[] =>
    ['ebook', 'music', 'vinyl'].map((format) =>
      fakeSource(`fake-${format}`, format, () => [
        item(format, `A ${format}`, { genres: ['Jazz', `Only ${format}`] }),
      ]),
    );

  it.each([
    ['shows music to an allowed user', [], ['ebook', 'music']],
    ['hides music from a user denied music_library', ['music_library'], ['ebook']],
    ['hides books from a user denied books', ['books'], ['music']],
  ])('%s', async (_name, denied, formats) => {
    // `vinyl` has no feature mapping, so it is shown to nobody.
    const { app: a, cookie } = await setup(everyFormat(), denied);
    const get = (url: string) => a.inject({ method: 'GET', url, headers: { cookie } });

    const list = LibraryGenresResponseSchema.parse((await get('/api/library/genres')).json());
    expect([...new Set(list.genres.map((g) => g.format))].sort()).toEqual(formats);

    const jazz = LibraryGenreItemsResponseSchema.parse((await get('/api/library/genres/Jazz')).json());
    expect(jazz.items.map((i) => i.format).sort()).toEqual(formats);
  });

  it.each([
    ['allowed', [], ['audiobook', 'comic', 'ebook', 'music', 'podcast']],
    ['denied music_library', ['music_library'], ['audiobook', 'comic', 'ebook', 'podcast']],
    [
      'denied every reading and listening feature',
      ['books', 'audiobooks', 'comics', 'podcasts'],
      ['music'],
    ],
  ])('POST /api/library/formats for a user %s', async (_name, denied, formats) => {
    const sources = ['ebook', 'audiobook', 'comic', 'podcast', 'music'].map((format) =>
      fakeSource(`fake-${format}`, format, () => [item(format, 'Same Name')]),
    );
    const { app: a, cookie } = await setup(sources, denied);
    const res = await a.inject({
      method: 'POST',
      url: '/api/library/formats',
      headers: { cookie },
      payload: { titles: ['Same Name'] },
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = LibraryFormatsResponseSchema.parse(res.json());
    expect(body.results['Same Name']).toEqual(formats);
    expect(body.itemResults).toEqual([formats]);
    expect(body.itemMatches[0]?.map((m) => m.format).sort()).toEqual(formats);
  });

  it('gates a new format by the features its source declares', async () => {
    const source = { ...everyFormat()[2]!, featureIds: ['comics'] };
    const { app: a, cookie } = await setup([source]);
    const res = await a.inject({ method: 'GET', url: '/api/library/genres/Jazz', headers: { cookie } });
    expect(res.json<{ items: unknown[] }>().items).toHaveLength(1);
  });

  it('rejects empty genre parameters with 400 and overly long genre parameters', async () => {
    const { app: a, cookie } = await setup([]);
    expect(
      (await a.inject({ method: 'GET', url: '/api/library/genres/%20%20', headers: { cookie } }))
        .statusCode,
    ).toBe(400);
    const tooLong = await a.inject({
      method: 'GET',
      url: `/api/library/genres/${'x'.repeat(201)}`,
      headers: { cookie },
    });
    // Fastify rejects > maxParamLength with 414; GenreParamSchema also enforces <= 200 with 400.
    expect([400, 414]).toContain(tooLong.statusCode);
  });

  it('returns an empty items array for a non-existent genre', async () => {
    const { app: a, cookie } = await setup([
      fakeSource('calibre-web', 'ebook', () => [
        item('1', 'Dune', { genres: ['Sci-Fi'] }),
      ]),
    ]);
    const res = await a.inject({
      method: 'GET',
      url: '/api/library/genres/Nonexistent',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = LibraryGenreItemsResponseSchema.parse(res.json());
    expect(body).toEqual({ genre: 'Nonexistent', items: [] });
  });
});
