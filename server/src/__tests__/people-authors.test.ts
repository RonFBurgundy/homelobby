import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  PeopleSearchResponseSchema,
  PersonPageSchema,
  type AudiobookItem,
  type BookItem,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type {
  AudiobookLibrarySource,
  EbookLibrarySource,
} from '../services/bookLibrary/types.js';
import {
  createAudiobookLibrarySourceRegistry,
  createEbookLibrarySourceRegistry,
} from '../services/bookLibrary/registry.js';

const TOKEN = 'hardcover-secret-token';

let app: FastifyInstance | undefined;
let db: Database.Database | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  db?.close();
  db = undefined;
  vi.unstubAllGlobals();
});

function ebook(id: number, title: string, authors: string[], published: string): BookItem {
  return {
    id,
    title,
    authors,
    summary: '',
    published,
    categories: [],
    hasCover: true,
    formats: [],
  };
}

function audiobook(id: string, title: string, authors: string[]): AudiobookItem {
  return {
    id,
    libraryId: 'lib',
    title,
    subtitle: null,
    authors,
    narrators: [],
    seriesName: null,
    publishedYear: '1969',
    description: null,
    genres: [],
    durationSeconds: null,
    numChapters: null,
    addedAt: null,
    coverUrl: `/api/audiobooks/${id}/cover`,
    downloadUrl: `/api/audiobooks/${id}/download`,
  };
}

function ebookSource(books: BookItem[]): EbookLibrarySource {
  return {
    sourceId: 'calibre-web',
    label: 'Fake ebooks',
    isAvailable: () => true,
    listBooks: async (params) => ({
      configured: true,
      feed: params.feed,
      query: params.query ?? '',
      books,
      hasMore: false,
      nextOffset: null,
    }),
    fetchCover: async () => null,
    fetchDownload: async () => null,
  };
}

/** Like Audiobookshelf, the text search does not match author names; only paging finds them. */
function audiobookSource(items: AudiobookItem[]): AudiobookLibrarySource {
  return {
    sourceId: 'audiobookshelf',
    label: 'Fake audiobooks',
    isAvailable: () => true,
    listAudiobooks: async () => ({ configured: true, items: [], total: 0 }),
    listItemsPage: async ({ page }) => ({
      configured: true,
      items: page === 0 ? items : [],
      hasMore: false,
    }),
    fetchCover: async () => null,
    fetchDownloadStream: async () => null,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface Upstreams {
  readonly hardcover?: 'ok' | 'fail' | 'empty';
  readonly openLibrary?: 'ok' | 'empty';
}

function stubUpstreams({ hardcover = 'ok', openLibrary = 'ok' }: Upstreams = {}) {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.host === 'api.hardcover.app') {
      if (hardcover === 'fail') return json({ error: 'boom' }, 500);
      const body = JSON.parse(String(init?.body)) as { query: string };
      if (body.query.includes('AuthorSearch')) {
        const hits =
          hardcover === 'ok'
            ? [{ document: { name: 'Frank Herbert', image: { url: 'https://img.example/fh.jpg' }, books: ['Dune'] } }]
            : [];
        return json({ data: { search: { results: { hits } } } });
      }
      const authors =
        hardcover === 'ok'
          ? [
              {
                name: 'Frank Herbert',
                bio: 'American science fiction author.',
                image: { url: 'https://img.example/fh.jpg' },
                slug: 'frank-herbert',
                born_date: '1920-10-08',
                death_date: '1986-02-11',
                contributions: [
                  { book: { id: 1, title: 'Dune', release_year: 1965, image: null } },
                  { book: { id: 2, title: 'Dune Messiah', release_year: 1969, image: null } },
                  { book: { id: 3, title: 'Children of Dune', release_year: 1976, image: null } },
                  { book: null },
                ],
              },
            ]
          : [];
      return json({ data: { authors } });
    }
    if (url.host === 'openlibrary.org') {
      if (url.pathname === '/search.json') {
        const docs =
          openLibrary === 'ok'
            ? [
                { key: '/works/OL9W', title: 'The Dosadi Experiment', author_name: ['Frank Herbert'], first_publish_year: 1977 },
                { key: '/works/OL8W', title: 'Unrelated', author_name: ['Someone Else'] },
              ]
            : [];
        return json({ docs });
      }
      if (url.pathname === '/search/authors.json') {
        const docs =
          openLibrary === 'ok'
            ? [{ key: 'OL79034A', name: 'Frank Herbert', top_work: 'Dune', work_count: 300 }]
            : [];
        return json({ docs });
      }
      if (url.pathname === '/authors/OL79034A.json') {
        return json({
          name: 'Frank Herbert',
          bio: { type: '/type/text', value: 'Open Library biography.' },
          birth_date: '8 October 1920',
          photos: [123],
        });
      }
      if (url.pathname === '/authors/OL79034A/works.json') {
        return json({
          entries: [
            { key: '/works/OL100W', title: 'The White Plague', first_publish_date: '1982', covers: [5] },
          ],
        });
      }
    }
    return json({ error: 'unexpected' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

interface SetupOptions {
  readonly token?: string;
  readonly ebooks?: BookItem[];
  readonly audiobooks?: AudiobookItem[];
  readonly libraries?: boolean;
}

async function setup(options: SetupOptions = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SESSION_SECRET: 'people-authors-test-secret-0123456789abcdef',
    ...(options.token === '' ? {} : { HARDCOVER_API_TOKEN: options.token ?? TOKEN }),
  });
  db = openDatabase(':memory:');
  const user = upsertUser(db, {
    plexUserId: 'plex-alice',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
  const libraries = options.libraries ?? true;
  app = await buildApp({
    config,
    db,
    logger: false,
    startBackgroundWorkers: false,
    ebookLibrarySources: createEbookLibrarySourceRegistry(
      libraries ? [ebookSource(options.ebooks ?? [])] : [],
    ),
    audiobookLibrarySources: createAudiobookLibrarySourceRegistry(
      libraries ? [audiobookSource(options.audiobooks ?? [])] : [],
    ),
  });
  const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;
  const get = (url: string) => app!.inject({ method: 'GET', url, headers: { cookie } });
  return { get };
}

const pageUrl = (name: string): string =>
  `/api/people/book-authors/${encodeURIComponent(encodeURIComponent(name))}`;

describe('people-authors', () => {
  it('search "frank herbert" returns one author hit (dedupes library + Hardcover)', async () => {
    stubUpstreams();
    const { get } = await setup({
      ebooks: [
        ebook(1, 'Dune', ['Herbert, Frank'], '1965-08-01'),
        ebook(2, 'Road to Dune', ['Brian Herbert; Frank Herbert'], '2005'),
      ],
    });

    const res = await get('/api/people/search?q=frank%20herbert');
    expect(res.statusCode).toBe(200);
    const { people } = PeopleSearchResponseSchema.parse(res.json());
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      sourceId: 'book-authors',
      id: 'Frank%20Herbert',
      name: 'Frank Herbert',
      roles: ['author'],
      imageUrl: 'https://img.example/fh.jpg',
      openRef: null,
    });
    expect(res.body).not.toContain(TOKEN);
  });

  it('page rows: library ebooks+audiobooks first, then requestable books not in the library; multi-author strings split', async () => {
    const fetchMock = stubUpstreams();
    const { get } = await setup({
      ebooks: [
        ebook(1, 'Dune', ['Frank Herbert'], '1965-08-01'),
        ebook(2, 'Man of Two Worlds', ['Brian Herbert; Frank Herbert'], '1986'),
        ebook(3, 'Hunters of Dune', ['Brian Herbert'], '2006'),
      ],
      audiobooks: [audiobook('a1', 'Dune Messiah', ['Frank Herbert']), audiobook('a2', 'Emma', ['Jane Austen'])],
    });

    const res = await get(pageUrl('Frank Herbert'));
    expect(res.statusCode).toBe(200);
    const page = PersonPageSchema.parse(res.json());
    expect(page.name).toBe('Frank Herbert');
    expect(page.bio).toBe('American science fiction author.');
    expect(page.facts).toEqual([
      { label: 'Born', value: '1920-10-08' },
      { label: 'Died', value: '1986-02-11' },
    ]);
    expect(page.links).toEqual([{ label: 'Hardcover', url: 'https://hardcover.app/authors/frank-herbert' }]);
    expect(page.rows.map((row) => row.key)).toEqual(['in-library', 'request']);
    expect(page.rows[0]!.credits.map((c) => [c.ref.provider, c.ref.id, c.availability])).toEqual([
      ['calibre-web', '1', 'available'],
      ['calibre-web', '2', 'available'],
      ['audiobookshelf', 'a1', 'available'],
    ]);
    // Newest first; owned titles and other people's books are left out.
    expect(page.rows[1]!.credits.map((c) => [c.title, c.ref.id, c.availability])).toEqual([
      ['The Dosadi Experiment', 'ol:/works/OL9W', 'requestable'],
      ['Children of Dune', 'hardcover:3', 'requestable'],
    ]);
    expect(page.rows[1]!.credits[1]!.seed).toMatchObject({
      id: 'hardcover:3',
      authors: ['Frank Herbert'],
      provider: 'hardcover',
    });
    const hosts = new Set(fetchMock.mock.calls.map(([input]) => new URL(String(input)).host));
    expect([...hosts].sort()).toEqual(['api.hardcover.app', 'openlibrary.org']);
  });

  it('without a Hardcover token it uses OpenLibrary for bio/photo', async () => {
    const fetchMock = stubUpstreams();
    const { get } = await setup({ token: '' });

    const page = PersonPageSchema.parse((await get(pageUrl('Frank Herbert'))).json());
    expect(page.bio).toBe('Open Library biography.');
    expect(page.imageUrl).toBe('https://covers.openlibrary.org/a/olid/OL79034A-L.jpg');
    expect(page.links[0]?.label).toBe('Open Library');
    expect(page.rows[0]!.credits.map((c) => c.ref.id)).toContain('openlibrary:/works/OL100W');
    expect(fetchMock.mock.calls.every(([input]) => !String(input).includes('hardcover'))).toBe(true);
  });

  it('Hardcover failure falls back to OpenLibrary', async () => {
    stubUpstreams({ hardcover: 'fail' });
    const { get } = await setup();

    const res = await get(pageUrl('Frank Herbert'));
    const page = PersonPageSchema.parse(res.json());
    expect(page.bio).toBe('Open Library biography.');
    expect(res.body).not.toContain(TOKEN);

    const search = PeopleSearchResponseSchema.parse(
      (await get('/api/people/search?q=frank%20herbert')).json(),
    );
    expect(search.people.map((p) => p.name)).toEqual(['Frank Herbert']);
  });

  it('serves an author whose name is not Latin', async () => {
    stubUpstreams({ hardcover: 'empty', openLibrary: 'empty' });
    const name = 'Фёдор Михайлович Достоевский';
    const { get } = await setup({ ebooks: [ebook(7, 'Идиот', [name], '1869')] });

    const res = await get(pageUrl(name));
    expect(res.statusCode).toBe(200);
    expect(PersonPageSchema.parse(res.json()).name).toBe(name);
  });

  it('an author with nothing anywhere is 404', async () => {
    stubUpstreams({ hardcover: 'empty', openLibrary: 'empty' });
    const { get } = await setup();

    const res = await get(pageUrl('Nobody Atall'));
    expect(res.statusCode).toBe(404);
  });

  it('no library configured registers no source', async () => {
    stubUpstreams();
    const { get } = await setup({ libraries: false });

    expect((await get(pageUrl('Frank Herbert'))).statusCode).toBe(404);
    const search = PeopleSearchResponseSchema.parse(
      (await get('/api/people/search?q=frank%20herbert')).json(),
    );
    expect(search.sources.map((s) => s.id)).not.toContain('book-authors');
  });

  it('Hardcover mixed roles keep only Author/null roles with non-null books and filter book-search results', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = new URL(String(input));
        if (url.host === 'api.hardcover.app') {
          const body = JSON.parse(String(init?.body)) as { query: string };
          if (body.query.includes('AuthorSearch')) {
            return json({
              data: {
                search: {
                  results: {
                    hits: [{ document: { name: 'Andy Serkis', image: null, books: ['The Hobbit'] } }],
                  },
                },
              },
            });
          }
          expect(body.query).toContain('contribution');
          return json({
            data: {
              authors: [
                {
                  name: 'Andy Serkis',
                  bio: 'Actor and author.',
                  image: null,
                  slug: 'andy-serkis',
                  contributions: [
                    { contribution: 'Author', book: { id: 10, title: 'Gollum: How We Made Movie Magic', release_year: 2003, image: null } },
                    { contribution: null, book: { id: 11, title: 'My Other Book', release_year: 2020, image: null } },
                    { contribution: 'author', book: { id: 12, title: 'Coauthored Work', release_year: 2021, image: null } },
                    { contribution: 'Narrator', book: { id: 13, title: 'The Hobbit', release_year: 1937, image: null } },
                    { contribution: 'Narration', book: { id: 14, title: 'The Fellowship of the Ring', release_year: 1954, image: null } },
                    { contribution: 'Reader', book: { id: 15, title: 'The Two Towers', release_year: 1954, image: null } },
                    { contribution: 'Author', book: null },
                  ],
                },
              ],
            },
          });
        }
        if (url.host === 'openlibrary.org' && url.pathname === '/search.json') {
          return json({
            docs: [
              // First author is Andy Serkis -> kept.
              { key: '/works/OL1W', title: 'First Author Book', author_name: ['Andy Serkis'], first_publish_year: 2022 },
              // Second author, but normalized title matches Hardcover author-role bibliography -> kept.
              { key: '/works/OL2W', title: 'Coauthored Work (Illustrated)', author_name: ['Jane Doe', 'Andy Serkis'], first_publish_year: 2021 },
              // Second author and NOT in Hardcover author-role bibliography -> dropped.
              { key: '/works/OL3W', title: 'The Hobbit', author_name: ['J.R.R. Tolkien', 'Andy Serkis'], first_publish_year: 1937 },
            ],
          });
        }
        return json({ docs: [] });
      }),
    );

    const { get } = await setup();
    const search = PeopleSearchResponseSchema.parse(
      (await get('/api/people/search?q=andy%20serkis')).json(),
    );
    expect(search.people.map((p) => p.name)).toEqual(['Andy Serkis']);

    const res = await get(pageUrl('Andy Serkis'));
    expect(res.statusCode).toBe(200);
    const page = PersonPageSchema.parse(res.json());
    const titles = page.rows.find((r) => r.key === 'request')!.credits.map((c) => c.title);
    expect(titles).toEqual([
      'First Author Book',
      'Coauthored Work (Illustrated)',
      'My Other Book',
      'Gollum: How We Made Movie Magic',
    ]);
    expect(titles).not.toContain('The Hobbit');
    expect(titles).not.toContain('The Fellowship of the Ring');
    expect(titles).not.toContain('The Two Towers');
  });

  it('narrator-only person gets no book-authors search hit and a 404 author page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = new URL(String(input));
        if (url.host === 'api.hardcover.app') {
          const body = JSON.parse(String(init?.body)) as { query: string };
          if (body.query.includes('AuthorSearch')) {
            return json({
              data: {
                search: {
                  results: {
                    hits: [{ document: { name: 'Rob Inglis', image: null, books: ['The Hobbit'] } }],
                  },
                },
              },
            });
          }
          return json({
            data: {
              authors: [
                {
                  name: 'Rob Inglis',
                  bio: 'Audiobook narrator.',
                  image: null,
                  slug: 'rob-inglis',
                  contributions: [
                    { contribution: 'Narrator', book: { id: 20, title: 'The Hobbit', release_year: 1937, image: null } },
                    { contribution: 'Narration', book: { id: 21, title: 'The Two Towers', release_year: 1954, image: null } },
                    { contribution: 'Reader', book: { id: 22, title: 'The Return of the King', release_year: 1955, image: null } },
                    { contribution: 'Narrator', book: null },
                  ],
                },
              ],
            },
          });
        }
        if (url.host === 'openlibrary.org' && url.pathname === '/search.json') {
          return json({
            docs: [
              { key: '/works/OL99W', title: 'The Hobbit', author_name: ['J.R.R. Tolkien', 'Rob Inglis'], first_publish_year: 1937 },
            ],
          });
        }
        return json({ docs: [] });
      }),
    );

    const { get } = await setup({
      audiobooks: [
        {
          ...audiobook('ab-hobbit', 'The Hobbit', ['J.R.R. Tolkien']),
          narrators: ['Rob Inglis'],
        },
      ],
    });

    const search = PeopleSearchResponseSchema.parse(
      (await get('/api/people/search?q=rob%20inglis')).json(),
    );
    expect(search.people.filter((p) => p.sourceId === 'book-authors')).toEqual([]);

    const pageRes = await get(pageUrl('Rob Inglis'));
    expect(pageRes.statusCode).toBe(404);
  });
});
