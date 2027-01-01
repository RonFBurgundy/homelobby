import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BooksListResponseSchema,
  LibraryFormatsResponseSchema,
  normalizeCrossFormatAuthor,
  requestMatchAuthorKey,
  normalizeCrossFormatTitle,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookRequest as insertBookRequest } from '../db/bookRequests.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import {
  createCalibreWebClient,
  type AudiobookshelfClient,
  type BookLibraryProvider,
  type BookMetadataProvider,
} from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createAudiobookshelfTitleSource,
  createCalibreWebTitleSource,
  createLibraryIndexService,
  createLibraryIndexStore,
  createLibraryTitleSourceRegistry,
  type LibraryTitle,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';
import { createDefaultLibraryTitleSourceRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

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

const t = (externalId: string, title: string, authors: string[] = ['A. Author']): LibraryTitle => ({
  externalId,
  title,
  authors,
});

describe('normalizeCrossFormatTitle', () => {
  it('matches the legacy browser behaviour for subtitles and punctuation', () => {
    expect(normalizeCrossFormatTitle('Dungeon Crawler Carl: A LitRPG Adventure')).toBe(
      'dungeon crawler carl',
    );
    expect(normalizeCrossFormatTitle('Project Hail Mary — A Novel')).toBe('project hail mary');
    expect(normalizeCrossFormatTitle('  The  Name-of-the Wind!! ')).toBe('the name of the wind');
  });

  it('keeps series volumes distinct but still ignores subtitles and digit-free notes', () => {
    const k = normalizeCrossFormatTitle;
    expect(k('Dungeon Crawler Carl, Book 1')).not.toBe(k('Dungeon Crawler Carl, Book 2'));
    expect(k('Dungeon Crawler Carl (Dungeon Crawler Carl, Book 1)')).not.toBe(
      k('Dungeon Crawler Carl (Dungeon Crawler Carl, Book 2)'),
    );
    expect(k('Dungeon Crawler Carl (Book 1)')).not.toBe(k('Dungeon Crawler Carl (Book 2)'));
    expect(k('Dungeon Crawler Carl #1')).not.toBe(k('Dungeon Crawler Carl #2'));
    expect(k('Dungeon Crawler Carl: A LitRPG Adventure')).toBe(k('Dungeon Crawler Carl'));
    expect(k('Dungeon Crawler Carl (Omnibus)')).toBe(k('Dungeon Crawler Carl'));
    expect(k('Café Society')).toBe(k('Cafe Society'));
    expect(k("Ender's Game")).toBe(k('Enders Game'));
  });

  it('strips every trailing edition note, not just the last one', () => {
    const k = normalizeCrossFormatTitle;
    const plain = k('Harry Potter and the Deathly Hallows');
    expect(k('Harry Potter and the Deathly Hallows (Full-Cast Edition) (Unabridged)')).toBe(plain);
    expect(k('Harry Potter and the Deathly Hallows [Dramatized Adaptation] (Unabridged)')).toBe(
      plain,
    );
    expect(k('Dungeon Crawler Carl (Book 2) (Unabridged)')).toBe(k('Dungeon Crawler Carl (Book 2)'));
    expect(k('Dungeon Crawler Carl (Book 2) (Unabridged)')).not.toBe(k('Dungeon Crawler Carl'));
    expect(k('(Untitled) (Unabridged)')).toBe('untitled unabridged');
  });

  it('never collapses a title to nothing', () => {
    expect(normalizeCrossFormatTitle('(Untitled)')).toBe('untitled');
    expect(normalizeCrossFormatTitle('1984')).toBe('1984');
  });

  it('normalises author order, initials, multi-author first entry, and diacritics', () => {
    const a = normalizeCrossFormatAuthor;
    expect(a(['Dinniman, Matt'])).toBe(a(['Matt Dinniman']));
    expect(a([])).toBe('');

    expect(a(['J.R.R. Tolkien'])).toBe('jrr tolkien');
    expect(a(['JRR Tolkien'])).toBe('jrr tolkien');
    expect(a(['J. R. R. Tolkien'])).toBe('jrr tolkien');
    expect(a(['Tolkien, J.R.R.'])).toBe('jrr tolkien');

    expect(a(['C. S. Lewis'])).toBe('cs lewis');
    expect(a(['C.S. Lewis'])).toBe('cs lewis');
    expect(a(['CS Lewis'])).toBe('cs lewis');

    expect(a(['George R. R. Martin'])).toBe(a(['George R.R. Martin']));
    expect(a(['George R. R. Martin'])).toBe(a(['George RR Martin']));
    expect(a(['George R. R. Martin'])).toBe(a(['Martin, George R.R.']));

    expect(a(['J.R.R. Tolkien', 'Christopher Tolkien'])).toBe(a(['JRR Tolkien', 'Alan Lee']));
    expect(a(['Tolkien, J. R. R.', 'Christopher Tolkien'])).toBe(a(['JRR Tolkien']));

    expect(a(['Graziano| Michael S. A.'])).toBe(a(['Michael S.A. Graziano']));
    expect(a(['Graziano| Michael S. A.'])).toBe(a(['Graziano, Michael S.A.']));
    expect(requestMatchAuthorKey(['Graziano| Michael S. A.'])).toBe(
      requestMatchAuthorKey(['Michael S.A. Graziano']),
    );
    expect(requestMatchAuthorKey(['Graziano| Michael S. A.'])).toBe(
      requestMatchAuthorKey(['Graziano, Michael S.A.']),
    );

    expect(a(['José'])).toBe(a(['Jose']));
    expect(normalizeCrossFormatTitle('José')).toBe(normalizeCrossFormatTitle('Jose'));
  });

  it('drops colon and dash subtitles, collapses title initials, and preserves volume distinctions', () => {
    const k = normalizeCrossFormatTitle;
    expect(k('Dune: Part One')).toBe(k('Dune'));
    expect(k('Dune – Part One')).toBe(k('Dune'));
    expect(k('Dune — Part One')).toBe(k('Dune'));

    expect(k('The Two Towers')).toBe(k('The Two Towers (Unabridged)'));
    expect(k('The Two Towers (Book 2)')).not.toBe(k('The Two Towers (Book 3)'));
    expect(k('The Two Towers (Book 2)')).not.toBe(k('The Two Towers'));

    expect(k('The A.B.C. Murders')).toBe(k('The ABC Murders'));
    expect(k('The A. B. C. Murders')).toBe(k('The ABC Murders'));
    expect(k('Plan A')).not.toBe(k('Plan B'));
  });
});

describe('library index service', () => {
  it('rebuilds every registered source, including a fake third format, and answers lookups', async () => {
    const db = openDatabase(':memory:');
    const sources = createLibraryTitleSourceRegistry([
      fakeSource('calibre-web', 'ebook', () => [t('1', 'Dungeon Crawler Carl: Book One')]),
      fakeSource('audiobookshelf', 'audiobook', () => [t('a', 'Dungeon Crawler Carl'), t('b', 'Other Book')]),
    ]);
    // A third integration plugs in with nothing but a registration.
    const comicDescriptor: IntegrationDescriptor = {
      slug: 'fakecomicshelf',
      name: 'Fake comic shelf',
      description: 'Comics',
      categories: ['books'],
      icon: 'book',
      envKeys: [],
      capabilities: [],
      register: {
        libraryTitleSources: (registry) =>
          registry.register(fakeSource('fakecomicshelf', 'comic', () => [t('c1', 'Dungeon Crawler Carl')])),
      },
      create: () => ({}),
    };
    const registry = createDefaultLibraryTitleSourceRegistry(createTestShared(), [comicDescriptor]);
    for (const s of sources.list()) registry.register(s);

    const service = createLibraryIndexService({ db, sources: registry, logger: silent });
    expect(service.lookup(['Dungeon Crawler Carl']).indexedAt).toEqual({
      comic: null,
      ebook: null,
      audiobook: null,
    });

    await service.refresh();
    const res = service.lookup(['Dungeon Crawler Carl', 'Other Book', 'Missing', '!!!']);
    expect(res.results).toEqual({
      'Dungeon Crawler Carl': ['audiobook', 'comic', 'ebook'],
      'Other Book': ['audiobook'],
      Missing: [],
      '!!!': [],
    });
    expect(Object.keys(res.indexedAt).sort()).toEqual(['audiobook', 'comic', 'ebook']);
    expect(res.indexedAt['comic']).toMatch(/^\d{4}-/);
    db.close();
  });

  it('keeps previous rows when a source fails, and logs a warning', async () => {
    const db = openDatabase(':memory:');
    let fail = false;
    const warn = vi.fn();
    const source = fakeSource('calibre-web', 'ebook', () => {
      if (fail) throw new Error('upstream down');
      return [t('1', 'Old Book')];
    });
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([source]),
      logger: { info: vi.fn(), warn },
    });
    await service.refresh();
    const stamp = service.lookup(['Old Book']).indexedAt['ebook'];
    fail = true;
    await service.refresh();
    expect(service.lookup(['Old Book']).results['Old Book']).toEqual(['ebook']);
    expect(service.lookup(['Old Book']).indexedAt['ebook']).toBe(stamp);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', err: 'upstream down' }),
      expect.stringContaining('keeping previous rows'),
    );
    db.close();
  });

  it('refuses to wipe a populated source on an empty sweep, but indexes an empty library', async () => {
    const db = openDatabase(':memory:');
    let titles = [t('1', 'Kept Book')];
    const warn = vi.fn();
    const source = fakeSource('calibre-web', 'ebook', () => titles);
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([source]),
      logger: { info: vi.fn(), warn },
    });
    await service.refresh();
    const stamp = service.lookup(['Kept Book']).indexedAt['ebook'];
    titles = [];
    await service.refresh();
    expect(service.lookup(['Kept Book']).results['Kept Book']).toEqual(['ebook']);
    expect(service.lookup(['Kept Book']).indexedAt['ebook']).toBe(stamp);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web' }),
      'Library index sweep returned no items; keeping previous rows',
    );

    const emptyDb = openDatabase(':memory:');
    const emptyService = createLibraryIndexService({
      db: emptyDb,
      sources: createLibraryTitleSourceRegistry([fakeSource('calibre-web', 'ebook', () => [])]),
      logger: silent,
    });
    await emptyService.refresh();
    expect(emptyService.lookup(['x']).indexedAt['ebook']).not.toBeNull();
    db.close();
    emptyDb.close();
  });

  it('replaces a source wholesale on success and clears it when unconfigured', async () => {
    const db = openDatabase(':memory:');
    let titles = [t('1', 'Gone Soon'), t('2', 'Stays')];
    let configured = true;
    const source: LibraryTitleSource = {
      id: 'audiobookshelf',
      format: 'audiobook',
      isConfigured: () => configured,
      async *listAllTitles() {
        for (const x of titles) yield x;
      },
    };
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([source]),
      logger: silent,
    });
    await service.refresh();
    titles = [t('2', 'Stays')];
    await service.refresh();
    expect(service.lookup(['Gone Soon']).results['Gone Soon']).toEqual([]);
    expect(service.lookup(['Stays']).results['Stays']).toEqual(['audiobook']);
    configured = false;
    await service.refresh();
    expect(service.lookup(['Stays']).results['Stays']).toEqual([]);
    expect(service.lookup(['Stays']).indexedAt['audiobook']).toBeNull();
    db.close();
  });

  it('is single-flight per source and refreshes by format', async () => {
    const db = openDatabase(':memory:');
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = fakeSource('calibre-web', 'ebook', async () => {
      calls += 1;
      await gate;
      return [t('1', 'Book')];
    });
    const other = vi.fn(() => [t('9', 'Audio')]);
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([slow, fakeSource('audiobookshelf', 'audiobook', other)]),
      logger: silent,
    });
    const first = service.refresh({ format: 'ebook' });
    const second = service.refresh({ format: 'ebook' });
    const third = service.refresh({ format: 'ebook' });
    release();
    await Promise.all([first, second, third]);
    // One running rebuild plus exactly one shared follow-up for every request made meanwhile.
    expect(calls).toBe(2);
    expect(other).not.toHaveBeenCalled();
    db.close();
  });

  it('picks up a change requested while a rebuild is already running', async () => {
    const db = openDatabase(':memory:');
    let reads = 0;
    let library = [t('1', 'Old')];
    let release: () => void = () => undefined;
    let gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const source = fakeSource('calibre-web', 'ebook', async () => {
      const snapshot = [...library];
      reads += 1;
      await gate;
      return snapshot;
    });
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([source]),
      logger: silent,
    });
    const running = service.refresh();
    await vi.waitFor(() => expect(reads).toBe(1));
    // The running rebuild has already read the library; a new book lands, then a refresh is requested.
    library = [t('1', 'Old'), t('2', 'Brand New')];
    const joined = service.refresh();
    const next = gate;
    gate = Promise.resolve();
    release();
    await next;
    await Promise.all([running, joined]);
    expect(service.lookup(['Brand New']).results['Brand New']).toEqual(['ebook']);
    db.close();
  });

  it('matches on author as well as title, tolerating author order and missing authors', async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('abs', 'audiobook', () => [
          t('1', 'Shared Title', ['Dinniman, Matt']),
          t('2', 'Anonymous Title', []),
        ]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([
      { title: 'Shared Title', authors: ['Matt Dinniman'] },
      { title: 'Shared Title', authors: ['Some Other Writer'] },
      { title: 'Shared Title' },
      { title: 'Anonymous Title', authors: ['Anyone'] },
      'Shared Title',
    ]);
    expect(res.itemResults).toEqual([['audiobook'], [], ['audiobook'], ['audiobook'], ['audiobook']]);
    db.close();
  });

  it('finds a library copy whose author is stored in Calibre "Last| First" form', async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [
          t('1', 'The Divine Farce (LeapLit)', ['Graziano| Michael S. A.']),
        ]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([
      { title: 'The Divine Farce', authors: ['Michael S.A. Graziano'] },
    ]);
    expect(res.itemResults).toEqual([['ebook']]);
    db.close();
  });

  it('pairs ebook and audiobook rows when providers punctuate author initials differently', async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [t('1', 'The Two Towers', ['J.R.R. Tolkien'])]),
        fakeSource('audiobookshelf', 'audiobook', () => [t('a', 'The Two Towers', ['JRR Tolkien'])]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([
      { title: 'The Two Towers', authors: ['J. R. R. Tolkien'] },
      { title: 'The Two Towers', authors: ['Tolkien, J.R.R.'] },
      { title: 'The Two Towers', authors: ['Someone Else'] },
    ]);
    expect(res.itemResults).toEqual([
      ['audiobook', 'ebook'],
      ['audiobook', 'ebook'],
      [],
    ]);
    db.close();
  });

  it('lookup returns itemMatches aligned with itemResults', async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [t('cw-42', 'Project Hail Mary', ['Andy Weir'])]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          t('abs-99', 'Project Hail Mary', ['Weir, Andy']),
        ]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([
      { title: 'Project Hail Mary', authors: ['Andy Weir'] },
      { title: 'Missing Book', authors: ['Nobody'] },
    ]);
    expect(res.itemResults).toEqual([['audiobook', 'ebook'], []]);
    expect(res.itemMatches).toEqual([
      [
        {
          format: 'audiobook',
          sourceId: 'audiobookshelf',
          externalId: 'abs-99',
          title: 'Project Hail Mary',
        },
        { format: 'ebook', sourceId: 'calibre-web', externalId: 'cw-42', title: 'Project Hail Mary' },
      ],
      [],
    ]);
    db.close();
  });

  it('exact-author match is ordered first', async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('abs-1', 'audiobook', () => [
          t('anon-1', 'Shared Title', []),
          t('exact-1', 'Shared Title', ['Exact Author']),
        ]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([{ title: 'Shared Title', authors: ['Exact Author'] }]);
    expect(res.itemMatches).toEqual([
      [
        { format: 'audiobook', sourceId: 'abs-1', externalId: 'exact-1', title: 'Shared Title' },
        { format: 'audiobook', sourceId: 'abs-1', externalId: 'anon-1', title: 'Shared Title' },
      ],
    ]);
    db.close();
  });

  it("carries each matched item's own raw title, which can differ from the looked-up one", async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('audiobookshelf', 'audiobook', () => [t('abs-1', 'Artemis', ['Andy Weir'])]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([{ title: 'Artemis: A Novel', authors: ['Andy Weir'] }]);
    expect(res.itemMatches[0]?.[0]?.title).toBe('Artemis');
    expect(res.itemMatches[0]?.[0]?.externalId).toBe('abs-1');
    db.close();
  });

  it('empty title → []', async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [t('1', 'Something', ['Author'])]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([{ title: '' }, { title: '   ' }]);
    expect(res.itemResults).toEqual([[], []]);
    expect(res.itemMatches).toEqual([[], []]);
    db.close();
  });

  it('runs the scheduled sweep on a timer and stops cleanly', async () => {
    vi.useFakeTimers();
    try {
      const db = openDatabase(':memory:');
      const list = vi.fn(() => [t('1', 'Timed')]);
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([fakeSource('calibre-web', 'ebook', list)]),
        logger: silent,
        startupDelayMs: 1_000,
        intervalMs: 10_000,
      });
      service.start();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(list).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(list).toHaveBeenCalledTimes(2);
      await service.stop();
      await vi.advanceTimersByTimeAsync(50_000);
      expect(list).toHaveBeenCalledTimes(2);
      expect(service.lookup(['Timed']).results['Timed']).toEqual(['ebook']);
      db.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('real source adapters', () => {
  function bookPage(ids: number[], nextOffset: number | null) {
    return {
      configured: true,
      feed: 'all' as const,
      query: '',
      books: ids.map((id) => ({
        id,
        title: `Book ${id}`,
        authors: ['Au'],
        summary: '',
        published: null,
        categories: [],
        hasCover: false,
        formats: [],
      })),
      hasMore: nextOffset !== null,
      nextOffset,
    };
  }

  async function drain(source: LibraryTitleSource): Promise<LibraryTitle[]> {
    const out: LibraryTitle[] = [];
    for await (const x of source.listAllTitles()) out.push(x);
    return out;
  }

  it('pages Calibre-Web through nextOffset until the feed ends', async () => {
    const listBooks = vi.fn(async ({ offset }: { offset?: number }) =>
      offset === undefined || offset === 0
        ? bookPage([1, 2], 2)
        : offset === 2
          ? bookPage([3], null)
          : bookPage([], null),
    );
    const provider = { isConfigured: true, listBooks } as unknown as BookLibraryProvider;
    const titles = await drain(createCalibreWebTitleSource(provider));
    expect(titles.map((x) => x.externalId)).toEqual(['1', '2', '3']);
    expect(listBooks).toHaveBeenCalledTimes(2);
  });

  it('stops at the page cap and logs when the upstream never ends', async () => {
    let offset = 0;
    const listBooks = vi.fn(async () => {
      offset += 1;
      return bookPage([offset], offset);
    });
    const warn = vi.fn();
    const provider = { isConfigured: true, listBooks } as unknown as BookLibraryProvider;
    const titles = await drain(createCalibreWebTitleSource(provider, { warn }, 3));
    expect(titles).toHaveLength(3);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', maxPages: 3 }),
      expect.stringContaining('page cap'),
    );
  });

  it('stops when the upstream cursor does not advance', async () => {
    const listBooks = vi.fn(async () => bookPage([1], 0));
    const provider = { isConfigured: true, listBooks } as unknown as BookLibraryProvider;
    expect(await drain(createCalibreWebTitleSource(provider))).toHaveLength(1);
    expect(listBooks).toHaveBeenCalledTimes(1);
  });

  it('pages Audiobookshelf until hasMore is false and honours its cap', async () => {
    const item = (id: string) => ({ id, title: `T ${id}`, authors: ['Au'] });
    const listItemsPage = vi.fn(async ({ page }: { page: number }) => ({
      configured: true,
      items: page === 0 ? [item('a'), item('b')] : [item('c')],
      hasMore: page === 0,
    }));
    const abs = { isConfigured: () => true, listItemsPage } as unknown as AudiobookshelfClient;
    expect((await drain(createAudiobookshelfTitleSource(abs))).map((x) => x.externalId)).toEqual([
      'a',
      'b',
      'c',
    ]);

    const endless = vi.fn(async () => ({ configured: true, items: [item('z')], hasMore: true }));
    const warn = vi.fn();
    const capped = await drain(
      createAudiobookshelfTitleSource(
        { isConfigured: () => true, listItemsPage: endless } as unknown as AudiobookshelfClient,
        { warn },
        4,
      ),
    );
    expect(capped).toHaveLength(4);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ maxPages: 4 }), expect.any(String));
  });
});

describe('artist lookups', () => {
  async function artistService() {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      // A second, made-up music integration needs nothing but the `music` format.
      sources: createLibraryTitleSourceRegistry([
        fakeSource('navidrome', 'music', () => [
          t('n1', 'Abbey Road', ['The Beatles']),
          t('n2', 'Revolver', ['The Beatles']),
        ]),
        fakeSource('fakemusic', 'music', () => [t('f1', 'Kind of Blue', ['Miles Davis'])]),
        fakeSource('calibre-web', 'ebook', () => [t('b1', 'Some Novel', ['Ann Author'])]),
      ]),
      logger: silent,
    });
    await service.refresh();
    return { db, service };
  }

  it('matches an artist by any of their albums, in either name order and any case', async () => {
    const { db, service } = await artistService();
    const res = service.lookup([
      { title: 'The Beatles', kind: 'artist' },
      { title: 'Beatles, The', kind: 'artist' },
      { title: 'MILES  DAVIS', kind: 'artist' },
      { title: 'Abbey Road', authors: ['Beatles, The'] },
    ]);
    expect(res.itemResults).toEqual([['music'], ['music'], ['music'], ['music']]);
    // One match per source is enough to say "owned", however many albums there are.
    expect(res.itemMatches[0]).toEqual([
      { format: 'music', sourceId: 'navidrome', externalId: 'n1', title: 'Abbey Road' },
    ]);
    expect(res.itemMatches[2]?.[0]?.sourceId).toBe('fakemusic');
    db.close();
  });

  it('tells apart artists whose names differ only outside the Latin alphabet', async () => {
    const db = openDatabase(':memory:');
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('navidrome', 'music', () => [
          t('n1', 'First Set', ['DJ 佐藤']),
          t('n2', 'Second Set', ['DJ 田中']),
        ]),
      ]),
      logger: silent,
    });
    await service.refresh();
    const res = service.lookup([
      { title: 'DJ 田中', kind: 'artist' },
      { title: 'DJ 鈴木', kind: 'artist' },
      { title: 'DJ', kind: 'artist' },
    ]);
    expect(res.itemResults).toEqual([['music'], [], []]);
    expect(res.itemMatches[0]?.map((m) => m.externalId)).toEqual(['n2']);
    db.close();
  });

  it('does not match unknown artists, album titles or authors of other formats', async () => {
    const { db, service } = await artistService();
    const res = service.lookup([
      { title: 'The Rolling Stones', kind: 'artist' },
      { title: 'Abbey Road', kind: 'artist' },
      { title: 'Ann Author', kind: 'artist' },
      { title: '!!!', kind: 'artist' },
      { title: 'The Beatles' },
    ]);
    expect(res.itemResults).toEqual([[], [], [], [], []]);
    expect(res.results).toEqual({ 'The Beatles': [] });
    db.close();
  });
});

describe('POST /api/library/formats', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(sources: LibraryTitleSource[], startWorkers = false) {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-idx',
      username: 'reader',
      email: 'reader@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: startWorkers,
      integrations: createDefaultIntegrationRegistry(),
      libraryTitleSources: createLibraryTitleSourceRegistry(sources),
      libraryIndexTiming: { startupDelayMs: 10, intervalMs: 60_000 },
      ...(startWorkers
        ? {
            statusEngine: {
              runOnce: async () => undefined,
              start: () => undefined,
              stop: async () => undefined,
              getStatusForUser: () => ({ services: [] }) as never,
            },
          }
        : {}),
    });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('accepts artist entries and rejects an unknown kind', async () => {
    const { app: server, cookie } = await setup([
      fakeSource('fakemusic', 'music', () => [t('n1', 'Abbey Road', ['The Beatles'])]),
    ], true);
    const post = (payload: object) =>
      server.inject({ method: 'POST', url: '/api/library/formats', headers: { cookie }, payload });
    await vi.waitFor(async () => {
      const res = await post({ items: [{ title: 'Beatles, The', kind: 'artist' }] });
      expect(res.statusCode).toBe(200);
      expect(res.json<{ itemResults: string[][] }>().itemResults).toEqual([['music']]);
    });
    expect((await post({ items: [{ title: 'x', kind: 'composer' }] })).statusCode).toBe(400);
  });

  it('refreshes only the request format when a book request reconciles to available', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-od',
      username: 'reader2',
      email: 'reader2@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    insertBookRequest(db, user, {
      kind: 'ebook',
      title: 'Fresh Arrival',
      authors: ['Ann Author'],
      provider: null,
      coverUrl: null,
      externalId: null,
      publishYear: null,
      isbn: null,
      seriesName: null,
      seriesPosition: null,
      sourceUrl: null,
      note: '',
    });
    const ebookList = vi.fn(() => [t('1', 'Fresh Arrival')]);
    const audioList = vi.fn(() => [t('a', 'Something')]);
    const calibreWeb = {
      isConfigured: true,
      listBooks: vi.fn(async () => ({
        configured: true,
        feed: 'all' as const,
        query: '',
        books: [
          {
            id: 1,
            title: 'Fresh Arrival',
            authors: ['Ann Author'],
            summary: '',
            published: null,
            categories: [],
            hasCover: false,
            formats: [],
          },
        ],
        hasMore: false,
        nextOffset: null,
      })),
    } as unknown as BookLibraryProvider;
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      calibreWeb,
      libraryTitleSources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', ebookList),
        fakeSource('audiobookshelf', 'audiobook', audioList),
      ]),
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/books',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    await vi.waitFor(() => expect(ebookList).toHaveBeenCalledTimes(1));
    expect(audioList).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    const { app: a } = await setup([]);
    const res = await a.inject({ method: 'POST', url: '/api/library/formats', payload: { titles: ['x'] } });
    expect(res.statusCode).toBe(401);
  });

  it('validates the body', async () => {
    const { app: a, cookie } = await setup([]);
    const post = (payload: unknown) =>
      a.inject({ method: 'POST', url: '/api/library/formats', headers: { cookie }, payload: payload as object });
    expect((await post({})).statusCode).toBe(400);
    expect((await post({ titles: 'nope' })).statusCode).toBe(400);
    expect((await post({ titles: Array.from({ length: 201 }, (_, i) => `t${i}`) })).statusCode).toBe(400);
    expect((await post({ titles: ['x'.repeat(301)] })).statusCode).toBe(400);
    expect((await post({ titles: [''] })).statusCode).toBe(400);
    expect((await post({ titles: Array.from({ length: 200 }, (_, i) => `t${i}`) })).statusCode).toBe(200);
    expect((await post({ titles: [] })).statusCode).toBe(200);
  });

  it('accepts author-aware items alongside titles and keeps titles working', async () => {
    const { app: a, cookie } = await setup(
      [fakeSource('abs', 'audiobook', () => [t('1', 'Shared Title', ['Dinniman, Matt'])])],
      true,
    );
    const post = async (payload: object) => {
      const res = await a.inject({ method: 'POST', url: '/api/library/formats', headers: { cookie }, payload });
      expect(res.statusCode).toBe(200);
      return LibraryFormatsResponseSchema.parse(res.json());
    };
    await vi.waitFor(async () => {
      expect((await post({ titles: ['Shared Title'] })).indexedAt['audiobook']).not.toBeNull();
    });
    const body = await post({
      titles: ['Shared Title'],
      items: [
        { title: 'Shared Title', authors: ['Matt Dinniman'] },
        { title: 'Shared Title', authors: ['Another Person'] },
      ],
    });
    expect(body.itemResults).toEqual([['audiobook'], ['audiobook'], []]);
    const bad = await a.inject({
      method: 'POST',
      url: '/api/library/formats',
      headers: { cookie },
      payload: { titles: Array.from({ length: 150 }, (_, i) => `t${i}`), items: Array.from({ length: 51 }, (_, i) => ({ title: `i${i}` })) },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('indexes registered sources on the startup sweep and serves per-format results', async () => {
    const { app: a, cookie } = await setup(
      [
        fakeSource('calibre-web', 'ebook', () => [t('1', 'Dungeon Crawler Carl: Book 1')]),
        fakeSource('audiobookshelf', 'audiobook', () => [t('a', 'Dungeon Crawler Carl')]),
        fakeSource('fakecomicshelf', 'comic', () => [t('c', 'Saga')]),
      ],
      true,
    );
    const query = async () => {
      const res = await a.inject({
        method: 'POST',
        url: '/api/library/formats',
        headers: { cookie },
        payload: { titles: ['Dungeon Crawler Carl', 'Saga', 'Nope'] },
      });
      expect(res.statusCode).toBe(200);
      return LibraryFormatsResponseSchema.parse(res.json());
    };
    await vi.waitFor(async () => {
      expect((await query()).indexedAt['comic']).not.toBeNull();
    });
    const body = await query();
    expect(body.results).toEqual({
      'Dungeon Crawler Carl': ['audiobook', 'ebook'],
      Saga: ['comic'],
      Nope: [],
    });
    expect(body.indexedAt['ebook']).not.toBeNull();
    expect(body.indexedAt['audiobook']).not.toBeNull();
  });
});

describe('library series index', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  function bookPage(
    books: ReadonlyArray<{
      readonly id: number;
      readonly title?: string;
      readonly authors?: string[];
      readonly seriesName?: string | null;
      readonly seriesPosition?: number | null;
    }>,
    nextOffset: number | null,
  ) {
    return {
      configured: true,
      feed: 'all' as const,
      query: '',
      books: books.map((b) => ({
        id: b.id,
        title: b.title ?? `Book ${b.id}`,
        authors: b.authors ?? ['A. Author'],
        summary: '',
        published: null,
        categories: [],
        hasCover: false,
        formats: [],
        ...(b.seriesName !== undefined ? { seriesName: b.seriesName } : {}),
        ...(b.seriesPosition !== undefined ? { seriesPosition: b.seriesPosition } : {}),
      })),
      hasMore: nextOffset !== null,
      nextOffset,
    };
  }

  async function drain(source: LibraryTitleSource): Promise<LibraryTitle[]> {
    const out: LibraryTitle[] = [];
    for await (const x of source.listAllTitles()) out.push(x);
    return out;
  }

  it('writes, replaces, reads, and clears series rows (including integer series_position) in the store and service', async () => {
    db = openDatabase(':memory:');
    const store = createLibraryIndexStore(db);
    const now = '2026-01-01T00:00:00.000Z';

    store.replaceSource(
      'calibre-web',
      'ebook',
      [
        {
          externalId: '10',
          title: 'Dune',
          authors: ['Frank Herbert'],
          seriesName: 'Dune Chronicles',
          seriesPosition: 1,
        },
        {
          externalId: '11',
          title: 'Dune Messiah',
          authors: ['Frank Herbert'],
          seriesName: '  Dune Chronicles  ',
          seriesPosition: 2.5,
        },
        {
          externalId: '12',
          title: 'Standalone',
          authors: ['Someone'],
          seriesName: null,
          seriesPosition: 3,
        },
        {
          externalId: '13',
          title: 'Blank Series',
          authors: ['Someone'],
          seriesName: '   ',
          seriesPosition: 1,
        },
        {
          externalId: '14',
          title: 'Children of Dune',
          authors: ['Frank Herbert'],
          seriesName: 'Dune Chronicles',
          seriesPosition: Number.NaN,
        },
      ],
      now,
    );

    expect(store.seriesByExternalId('calibre-web')).toEqual(
      new Map([
        ['10', { name: 'Dune Chronicles', position: 1 }],
        ['11', { name: 'Dune Chronicles', position: null }],
        ['14', { name: 'Dune Chronicles', position: null }],
      ]),
    );
    expect(store.seriesByExternalId('audiobookshelf')).toEqual(new Map());

    // Replacing removes stale series entries and updates changed ones.
    store.replaceSource(
      'calibre-web',
      'ebook',
      [
        {
          externalId: '11',
          title: 'Dune Messiah',
          authors: ['Frank Herbert'],
          seriesName: 'Dune',
          seriesPosition: 2,
        },
      ],
      now,
    );
    expect(store.seriesByExternalId('calibre-web')).toEqual(
      new Map([['11', { name: 'Dune', position: 2 }]]),
    );

    // Clearing the source removes all series entries for that source.
    store.clearSource('calibre-web');
    expect(store.seriesByExternalId('calibre-web')).toEqual(new Map());

    // Service delegates seriesByExternalId to the store.
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [
          {
            externalId: '21',
            title: 'Leviathan Wakes',
            authors: ['James S. A. Corey'],
            seriesName: 'The Expanse',
            seriesPosition: 1,
          },
        ]),
      ]),
      logger: silent,
    });
    await service.refresh();
    expect(service.seriesByExternalId('calibre-web')).toEqual(
      new Map([['21', { name: 'The Expanse', position: 1 }]]),
    );
  });

  it('enriches Calibre-Web titles with seriesName via listCollections and paged listCollectionBooks', async () => {
    const listCollections = vi.fn(async () => ({
      configured: true,
      shelves: [],
      series: [
        { id: '100', kind: 'series' as const, name: 'The Expanse', itemCount: 2 },
        { id: '200', kind: 'series' as const, name: 'Dune Chronicles', itemCount: 1 },
      ],
    }));
    const listCollectionBooks = vi.fn(async (_kind: 'shelf' | 'series', id: string, offset?: number) => {
      if (id === '100') {
        return offset === undefined
          ? bookPage([{ id: 1 }], 1)
          : bookPage([{ id: 2 }], null);
      }
      if (id === '200') {
        return bookPage([{ id: 3 }], null);
      }
      return bookPage([], null);
    });
    const listBooks = vi.fn(async () =>
      bookPage(
        [
          { id: 1, title: 'Leviathan Wakes' },
          { id: 2, title: "Caliban's War" },
          { id: 3, title: 'Dune', seriesName: 'Original Series' },
          { id: 4, title: 'Standalone' },
        ],
        null,
      ),
    );
    const provider = {
      isConfigured: true,
      listBooks,
      listCollections,
      listCollectionBooks,
    } as unknown as BookLibraryProvider;

    const titles = await drain(createCalibreWebTitleSource(provider));
    expect(listCollections).toHaveBeenCalledTimes(1);
    expect(listCollectionBooks).toHaveBeenCalledWith('series', '100');
    expect(listCollectionBooks).toHaveBeenCalledWith('series', '100', 1);
    expect(listCollectionBooks).toHaveBeenCalledWith('series', '200');
    expect(titles.map((x) => ({ id: x.externalId, seriesName: x.seriesName }))).toEqual([
      { id: '1', seriesName: 'The Expanse' },
      { id: '2', seriesName: 'The Expanse' },
      // Existing book.seriesName must not be overridden.
      { id: '3', seriesName: 'Original Series' },
      { id: '4', seriesName: null },
    ]);
  });

  it('degrades cleanly and logs when collection methods are absent or fail, and enforces series/page caps', async () => {
    const warnMissing = vi.fn();
    const withoutCollections = {
      isConfigured: true,
      listBooks: vi.fn(async () => bookPage([{ id: 1 }], null)),
    } as unknown as BookLibraryProvider;
    const missingTitles = await drain(createCalibreWebTitleSource(withoutCollections, { warn: warnMissing }));
    expect(missingTitles[0]?.seriesName).toBeNull();
    expect(warnMissing).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web' }),
      expect.stringContaining('collection methods'),
    );

    // Per-series failure logs a warning and still indexes other series.
    const warnSeriesErr = vi.fn();
    const partialErrorProvider = {
      isConfigured: true,
      listBooks: vi.fn(async () => bookPage([{ id: 1 }, { id: 2 }], null)),
      listCollections: vi.fn(async () => ({
        configured: true,
        shelves: [],
        series: [
          { id: '10', kind: 'series' as const, name: 'Broken Series', itemCount: 1 },
          { id: '11', kind: 'series' as const, name: 'Working Series', itemCount: 1 },
        ],
      })),
      listCollectionBooks: vi.fn(async (_kind: 'shelf' | 'series', id: string) => {
        if (id === '10') throw new Error('series 500');
        return bookPage([{ id: 2 }], null);
      }),
    } as unknown as BookLibraryProvider;
    const partialTitles = await drain(
      createCalibreWebTitleSource(partialErrorProvider, { warn: warnSeriesErr }),
    );
    expect(partialTitles.map((x) => x.seriesName)).toEqual([null, 'Working Series']);
    expect(warnSeriesErr).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', seriesId: '10', err: 'series 500' }),
      expect.stringContaining('skipping series'),
    );

    // Caps on series count and pages per series stop endless loops and log warnings.
    const warnCaps = vi.fn();
    let seriesOffset = 0;
    const cappedProvider = {
      isConfigured: true,
      listBooks: vi.fn(async () => bookPage([{ id: 1 }, { id: 2 }, { id: 3 }], null)),
      listCollections: vi.fn(async () => ({
        configured: true,
        shelves: [],
        series: [
          { id: '1', kind: 'series' as const, name: 'Endless Series', itemCount: 999 },
          { id: '2', kind: 'series' as const, name: 'Skipped Series', itemCount: 1 },
        ],
      })),
      listCollectionBooks: vi.fn(async () => {
        seriesOffset += 1;
        return bookPage([{ id: seriesOffset }], seriesOffset);
      }),
    } as unknown as BookLibraryProvider;
    const cappedTitles = await drain(
      createCalibreWebTitleSource(cappedProvider, { warn: warnCaps }, 10, 1, 2),
    );
    expect(cappedTitles.map((x) => x.seriesName)).toEqual([
      'Endless Series',
      'Endless Series',
      null,
    ]);
    expect(warnCaps).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', seriesCount: 2, maxSeries: 1 }),
      expect.stringContaining('series cap'),
    );
    expect(warnCaps).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', seriesId: '1', maxSeriesPages: 2 }),
      expect.stringContaining('per-series page cap'),
    );
  });

  it('passes through seriesName from Audiobookshelf items', async () => {
    const abs = {
      isConfigured: () => true,
      listItemsPage: vi.fn(async () => ({
        configured: true,
        items: [
          { id: 'ab-1', title: 'Dune', authors: ['Frank Herbert'], genres: [], coverUrl: null, seriesName: 'Dune #1' },
          { id: 'ab-2', title: 'Standalone', authors: ['Other'], genres: [], coverUrl: null, seriesName: null },
        ],
        hasMore: false,
      })),
    } as unknown as AudiobookshelfClient;
    const titles = await drain(createAudiobookshelfTitleSource(abs));
    expect(titles.map((x) => ({ id: x.externalId, seriesName: x.seriesName }))).toEqual([
      { id: 'ab-1', seriesName: 'Dune #1' },
      { id: 'ab-2', seriesName: null },
    ]);
  });

  it('forwards offset query parameter in CalibreWebClient.listCollectionBooks when offset > 0', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      requestedUrls.push(String(input));
      return new Response(
        '<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>',
        { status: 200, headers: { 'content-type': 'application/atom+xml' } },
      );
    }) as unknown as typeof fetch;

    const config = loadConfig({
      NODE_ENV: 'test',
      CALIBRE_WEB_URL: 'http://192.168.1.50:8083',
    });
    const client = createCalibreWebClient({ config, fetchImpl });

    await client.listCollectionBooks('series', '42');
    await client.listCollectionBooks('series', '42', 20);

    expect(requestedUrls).toEqual([
      'http://192.168.1.50:8083/opds/series/42',
      'http://192.168.1.50:8083/opds/series/42?offset=20',
    ]);
  });

  it('enriches seriesName and seriesPosition from bookMetadata without overwriting existing seriesName', async () => {
    db = openDatabase(':memory:');
    const search = vi.fn(async (query: string) => {
      if (query === 'Leviathan Wakes James S. A. Corey') {
        return {
          query,
          source: 'shelfmark' as const,
          results: [
            {
              externalId: 'shelfmark:other',
              title: 'Unrelated Book',
              authors: ['Someone'],
              publishYear: 2011,
              isbn: null,
              coverUrl: null,
              seriesName: 'Wrong Series',
              seriesPosition: 9,
            },
            {
              externalId: 'shelfmark:1',
              title: 'Leviathan Wakes: A Novel',
              authors: ['James S. A. Corey'],
              publishYear: 2011,
              isbn: null,
              coverUrl: null,
              seriesName: 'The Expanse',
              seriesPosition: 1,
            },
          ],
        };
      }
      if (query === "Caliban's War James S. A. Corey") {
        return {
          query,
          source: 'shelfmark' as const,
          results: [
            {
              externalId: 'shelfmark:2',
              title: "Caliban's War",
              authors: ['James S. A. Corey'],
              publishYear: 2012,
              isbn: null,
              coverUrl: null,
              seriesName: 'Hardcover Different Name',
              seriesPosition: 2,
            },
          ],
        };
      }
      if (query === 'No Match Book Some Author') {
        return {
          query,
          source: 'shelfmark' as const,
          results: [
            {
              externalId: 'shelfmark:3',
              title: 'Completely Different Title',
              authors: ['Some Author'],
              publishYear: 2020,
              isbn: null,
              coverUrl: null,
              seriesName: 'Should Not Apply',
              seriesPosition: 4,
            },
          ],
        };
      }
      return { query, source: 'shelfmark' as const, results: [] };
    });

    const bookMetadata = {
      shelfmarkUrl: 'http://shelfmark.local',
      search,
    } as unknown as BookMetadataProvider;

    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [
          {
            externalId: '1',
            title: 'Leviathan Wakes',
            authors: ['James S. A. Corey'],
            seriesName: null,
          },
          {
            externalId: '2',
            title: "Caliban's War",
            authors: ['James S. A. Corey'],
            seriesName: 'Calibre Expanse',
          },
          {
            externalId: '3',
            title: "Abaddon's Gate",
            authors: ['James S. A. Corey'],
            seriesName: 'Already Complete',
            seriesPosition: 3,
          },
          {
            externalId: '4',
            title: 'No Match Book',
            authors: ['Some Author'],
            seriesName: null,
          },
        ]),
        fakeSource('audiobookshelf', 'audiobook', () => [
          {
            externalId: 'ab-1',
            title: 'Audio Book',
            authors: ['Voice'],
            seriesName: null,
          },
        ]),
      ]),
      bookMetadata,
      logger: silent,
    });

    await service.refresh();
    await service.idle();

    // Title 3 already had both seriesName + seriesPosition, and audiobookshelf is not ebook.
    expect(search).toHaveBeenCalledTimes(3);
    expect(search).toHaveBeenCalledWith('Leviathan Wakes James S. A. Corey');
    expect(search).toHaveBeenCalledWith("Caliban's War James S. A. Corey");
    expect(search).toHaveBeenCalledWith('No Match Book Some Author');

    expect(service.seriesByExternalId('calibre-web')).toEqual(
      new Map([
        ['1', { name: 'The Expanse', position: 1 }],
        // Existing Calibre seriesName preserved; metadata fills missing position.
        ['2', { name: 'Calibre Expanse', position: 2 }],
        ['3', { name: 'Already Complete', position: 3 }],
      ]),
    );
  });

  describe('incremental series enrichment', () => {
    const provider = (search: unknown): BookMetadataProvider =>
      ({ shelfmarkUrl: 'http://shelfmark.local', search }) as unknown as BookMetadataProvider;
    const hit = (query: string, series: string | null) => ({
      query,
      source: 'shelfmark' as const,
      results:
        series === null
          ? []
          : [
              {
                externalId: 's',
                title: query.replace(' Author', ''),
                authors: ['Author'],
                publishYear: 2020,
                isbn: null,
                coverUrl: null,
                seriesName: series,
                seriesPosition: 1,
              },
            ],
    });
    const books = (n: number): LibraryTitle[] =>
      Array.from({ length: n }, (_, i) => ({
        externalId: String(i + 1),
        title: `Book ${String.fromCharCode(65 + i)}`,
        authors: ['Author'],
        seriesName: null,
      }));

    it('saves titles before enrichment finishes', async () => {
      db = openDatabase(':memory:');
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const search = vi.fn(async (q: string) => {
        await gate;
        return hit(q, 'Slow Series');
      });
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([fakeSource('calibre-web', 'ebook', () => books(2))]),
        bookMetadata: provider(search),
        logger: silent,
      });
      await service.refresh();
      expect(service.lookup(['Book A']).results['Book A']).toEqual(['ebook']);
      expect(service.seriesByExternalId('calibre-web').size).toBe(0);
      release();
      await service.idle();
      expect(service.seriesByExternalId('calibre-web').get('1')).toEqual({ name: 'Slow Series', position: 1 });
    });

    it('never repeats lookups across sweeps, including no-match results, until the window passes', async () => {
      db = openDatabase(':memory:');
      let clock = new Date('2026-01-01T00:00:00Z');
      const search = vi.fn(async (q: string) => hit(q, q.startsWith('Book A') ? 'Found' : null));
      const info = vi.fn();
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([fakeSource('calibre-web', 'ebook', () => books(3))]),
        bookMetadata: provider(search),
        logger: { info, warn: vi.fn() },
        now: () => clock,
      });
      await service.refresh();
      await service.idle();
      expect(search).toHaveBeenCalledTimes(3);
      expect(info).toHaveBeenCalledWith(
        { source: 'calibre-web', looked_up: 3, matched: 1, cached_skips: 0, remaining: 0 },
        expect.any(String),
      );

      clock = new Date('2026-01-10T00:00:00Z');
      await service.refresh();
      await service.idle();
      expect(search).toHaveBeenCalledTimes(3);
      // The matched series survives the re-save through the remembered result.
      expect(service.seriesByExternalId('calibre-web').get('1')).toEqual({ name: 'Found', position: 1 });

      clock = new Date('2026-03-01T00:00:00Z');
      await service.refresh();
      await service.idle();
      expect(search).toHaveBeenCalledTimes(5);
    });

    it('respects the per-sweep budget and continues on the next sweep', async () => {
      db = openDatabase(':memory:');
      const search = vi.fn(async (q: string) => hit(q, 'S'));
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([fakeSource('calibre-web', 'ebook', () => books(5))]),
        bookMetadata: provider(search),
        maxEnrichAttempts: 2,
        logger: silent,
      });
      await service.refresh();
      await service.idle();
      expect(search).toHaveBeenCalledTimes(2);
      await service.refresh();
      await service.idle();
      expect(search).toHaveBeenCalledTimes(4);
      await service.refresh();
      await service.idle();
      expect(search).toHaveBeenCalledTimes(5);
      expect(service.seriesByExternalId('calibre-web').size).toBe(5);
    });

    it('keeps at most three lookups in flight', async () => {
      db = openDatabase(':memory:');
      let active = 0;
      let peak = 0;
      const search = vi.fn(async (q: string) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return hit(q, 'S');
      });
      const service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([fakeSource('calibre-web', 'ebook', () => books(9))]),
        bookMetadata: provider(search),
        logger: silent,
      });
      await service.refresh();
      await service.idle();
      expect(search).toHaveBeenCalledTimes(9);
      expect(peak).toBe(3);
    });

    it('stops enrichment on shutdown', async () => {
      db = openDatabase(':memory:');
      let service!: ReturnType<typeof createLibraryIndexService>;
      const search = vi.fn(async (q: string) => {
        void service.stop();
        return hit(q, 'S');
      });
      service = createLibraryIndexService({
        db,
        sources: createLibraryTitleSourceRegistry([fakeSource('calibre-web', 'ebook', () => books(8))]),
        bookMetadata: provider(search),
        enrichConcurrency: 1,
        logger: silent,
      });
      await service.refresh();
      await service.idle();
      expect(search.mock.calls.length).toBeLessThan(3);
    });
  });

  it('skips metadata enrichment when bookMetadata is absent or unconfigured, caps attempts, and degrades on errors', async () => {
    db = openDatabase(':memory:');

    // Unconfigured bookMetadata (shelfmarkUrl: null) must not call search.
    const unconfiguredSearch = vi.fn();
    const unconfiguredService = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [
          { externalId: '1', title: 'Dune', authors: ['Frank Herbert'], seriesName: 'Dune' },
        ]),
      ]),
      bookMetadata: {
        shelfmarkUrl: null,
        search: unconfiguredSearch,
      } as unknown as BookMetadataProvider,
      logger: silent,
    });
    await unconfiguredService.refresh();
    expect(unconfiguredSearch).not.toHaveBeenCalled();
    expect(unconfiguredService.seriesByExternalId('calibre-web')).toEqual(
      new Map([['1', { name: 'Dune', position: null }]]),
    );

    // Attempt cap stops enrichment cleanly and logs a warning while still indexing all titles.
    const warnCap = vi.fn();
    const cappedSearch = vi.fn(async (query: string) => ({
      query,
      source: 'shelfmark' as const,
      results: [
        {
          externalId: 's',
          title: query.replace(' Author', ''),
          authors: ['Author'],
          publishYear: 2020,
          isbn: null,
          coverUrl: null,
          seriesName: 'Capped Series',
          seriesPosition: 1,
        },
      ],
    }));
    const cappedService = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [
          { externalId: '1', title: 'Book One', authors: ['Author'], seriesName: null },
          { externalId: '2', title: 'Book Two', authors: ['Author'], seriesName: null },
          { externalId: '3', title: 'Book Three', authors: ['Author'], seriesName: 'Fallback' },
        ]),
      ]),
      bookMetadata: {
        shelfmarkUrl: 'http://shelfmark.local',
        search: cappedSearch,
      } as unknown as BookMetadataProvider,
      maxEnrichAttempts: 2,
      logger: { info: vi.fn(), warn: warnCap },
    });
    await cappedService.refresh();
    await cappedService.idle();
    expect(cappedSearch).toHaveBeenCalledTimes(2);
    expect(warnCap).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', maxEnrich: 2 }),
      expect.stringContaining('attempt cap'),
    );
    expect(cappedService.seriesByExternalId('calibre-web')).toEqual(
      new Map([
        ['1', { name: 'Capped Series', position: 1 }],
        ['2', { name: 'Capped Series', position: 1 }],
        ['3', { name: 'Fallback', position: null }],
      ]),
    );

    // Repeated upstream errors log warnings, abort remaining enrichment, and keep sweep intact.
    const warnErr = vi.fn();
    const failingSearch = vi.fn(async () => {
      throw new Error('HTTP 429 rate limited');
    });
    const failingService = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([
        fakeSource('calibre-web', 'ebook', () => [
          { externalId: '1', title: 'Book 1', authors: ['Author'], seriesName: 'Fallback 1' },
          { externalId: '2', title: 'Book 2', authors: ['Author'], seriesName: 'Fallback 2' },
          { externalId: '3', title: 'Book 3', authors: ['Author'], seriesName: 'Fallback 3' },
        ]),
      ]),
      bookMetadata: {
        shelfmarkUrl: 'http://shelfmark.local',
        search: failingSearch,
      } as unknown as BookMetadataProvider,
      maxConsecutiveEnrichFailures: 2,
      enrichConcurrency: 1,
      logger: { info: vi.fn(), warn: warnErr },
    });
    await failingService.refresh();
    await failingService.idle();
    expect(failingSearch).toHaveBeenCalledTimes(2);
    expect(warnErr).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', err: 'HTTP 429 rate limited' }),
      expect.stringContaining('skipping title'),
    );
    expect(warnErr).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'calibre-web', consecutiveFailures: 2 }),
      expect.stringContaining('repeated failures'),
    );
    expect(failingService.seriesByExternalId('calibre-web')).toEqual(
      new Map([
        ['1', { name: 'Fallback 1', position: null }],
        ['2', { name: 'Fallback 2', position: null }],
        ['3', { name: 'Fallback 3', position: null }],
      ]),
    );
  });

  it('enriches /api/books and /api/books/collections/:kind/:id with indexed seriesName and seriesPosition without overriding existing values', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-series-route',
      username: 'reader-series',
      email: 'reader-series@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

    const calibreWeb = {
      isConfigured: true,
      listBooks: vi.fn(async () =>
        bookPage(
          [
            { id: 1, title: 'Leviathan Wakes', authors: ['James S. A. Corey'] },
            {
              id: 2,
              title: 'Dune',
              authors: ['Frank Herbert'],
              seriesName: 'Book-Provided Series',
              seriesPosition: 9,
            },
            { id: 3, title: 'Standalone', authors: ['Someone'], seriesName: null },
            { id: 4, title: "Caliban's War", authors: ['James S. A. Corey'] },
          ],
          null,
        ),
      ),
      listCollections: vi.fn(async () => ({
        configured: true,
        shelves: [],
        series: [
          { id: '7', kind: 'series' as const, name: 'The Expanse', itemCount: 1 },
          { id: '8', kind: 'series' as const, name: 'Indexed Dune', itemCount: 1 },
        ],
      })),
      listCollectionBooks: vi.fn(async (_kind: 'shelf' | 'series', id: string) => {
        if (id === '7') {
          return bookPage([{ id: 1, title: 'Leviathan Wakes', authors: ['James S. A. Corey'] }], null);
        }
        if (id === '8') return bookPage([{ id: 2, title: 'Dune', authors: ['Frank Herbert'] }], null);
        return bookPage([], null);
      }),
    } as unknown as BookLibraryProvider;

    const bookMetadata = {
      shelfmarkUrl: 'http://shelfmark.local',
      search: vi.fn(async (query: string) => {
        if (query === 'Leviathan Wakes James S. A. Corey') {
          return {
            query,
            source: 'shelfmark' as const,
            results: [
              {
                externalId: 'shelfmark:1',
                title: 'Leviathan Wakes',
                authors: ['James S. A. Corey'],
                publishYear: 2011,
                isbn: null,
                coverUrl: null,
                seriesName: 'Hardcover Expanse',
                seriesPosition: 1,
              },
            ],
          };
        }
        if (query === "Caliban's War James S. A. Corey") {
          return {
            query,
            source: 'shelfmark' as const,
            results: [
              {
                externalId: 'shelfmark:4',
                title: "Caliban's War",
                authors: ['James S. A. Corey'],
                publishYear: 2012,
                isbn: null,
                coverUrl: null,
                seriesName: 'The Expanse',
                seriesPosition: 2,
              },
            ],
          };
        }
        if (query === 'Dune Frank Herbert') {
          return {
            query,
            source: 'shelfmark' as const,
            results: [
              {
                externalId: 'shelfmark:2',
                title: 'Dune',
                authors: ['Frank Herbert'],
                publishYear: 1965,
                isbn: null,
                coverUrl: null,
                seriesName: 'Dune',
                seriesPosition: 1,
              },
            ],
          };
        }
        return { query, source: 'shelfmark' as const, results: [] };
      }),
    } as unknown as BookMetadataProvider;

    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: true,
      calibreWeb,
      bookMetadata,
      libraryTitleSources: createLibraryTitleSourceRegistry([
        createCalibreWebTitleSource(calibreWeb),
      ]),
      libraryIndexTiming: { startupDelayMs: 5, intervalMs: 60_000 },
      statusEngine: {
        runOnce: async () => undefined,
        start: () => undefined,
        stop: async () => undefined,
        getStatusForUser: () => ({ services: [] }) as never,
      },
    });

    // Wait for the startup library index sweep to populate the series table.
    await vi.waitFor(async () => {
      const res = await app!.inject({
        method: 'GET',
        url: '/api/books?feed=all',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = BooksListResponseSchema.parse(res.json());
      expect(parsed.books.find((b) => b.id === 4)?.seriesPosition).toBe(2);
    });

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/books?feed=all',
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = BooksListResponseSchema.parse(listRes.json());
    expect(
      listBody.books.map((b) => ({
        id: b.id,
        seriesName: b.seriesName,
        seriesPosition: b.seriesPosition,
      })),
    ).toEqual([
      { id: 1, seriesName: 'The Expanse', seriesPosition: 1 },
      { id: 2, seriesName: 'Book-Provided Series', seriesPosition: 9 },
      { id: 3, seriesName: null, seriesPosition: undefined },
      { id: 4, seriesName: 'The Expanse', seriesPosition: 2 },
    ]);

    const colRes = await app.inject({
      method: 'GET',
      url: '/api/books/collections/series/7',
      headers: { cookie },
    });
    expect(colRes.statusCode).toBe(200);
    const colBody = BooksListResponseSchema.parse(colRes.json());
    expect(
      colBody.books.map((b) => ({
        id: b.id,
        seriesName: b.seriesName,
        seriesPosition: b.seriesPosition,
      })),
    ).toEqual([{ id: 1, seriesName: 'The Expanse', seriesPosition: 1 }]);
  });
});
