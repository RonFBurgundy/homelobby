import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createAudiobookLibrarySourceRegistry,
  createEbookLibrarySourceRegistry,
  type AudiobookLibrarySource,
  type EbookLibrarySource,
} from '../services/bookLibrary/index.js';

const COVER = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const EPUB = Buffer.from('PK\x03\x04fake-epub');

function fakeEbooks(available = true): EbookLibrarySource {
  return {
    sourceId: 'fake-ebooks',
    label: 'Fake Ebooks',
    isAvailable: () => available,
    listBooks: async ({ feed, query = '' }) => ({
      configured: true,
      feed,
      query,
      books: [
        {
          id: 7,
          title: 'Fake Book',
          authors: ['Fay Ker'],
          summary: '',
          published: null,
          categories: [],
          hasCover: true,
          formats: [{ format: 'epub' as const, mimeType: 'application/epub+zip' }],
        },
      ],
      hasMore: false,
      nextOffset: null,
    }),
    fetchCover: async (id) => (id === 7 ? { buffer: COVER, contentType: 'image/jpeg' } : null),
    fetchDownload: async (id, format) =>
      id === 7
        ? { buffer: EPUB, contentType: 'application/epub+zip', filename: `fake.${format}` }
        : null,
  };
}

function fakeAudiobooks(available = true): AudiobookLibrarySource {
  return {
    sourceId: 'fake-audio',
    label: 'Fake Audio',
    isAvailable: () => available,
    listAudiobooks: async () => ({
      configured: true,
      total: 1,
      items: [
        {
          id: 'abc',
          libraryId: 'lib',
          title: 'Fake Listen',
          subtitle: null,
          authors: ['Nan Arrator'],
          narrators: [],
          seriesName: null,
          publishedYear: null,
          description: null,
          genres: [],
          durationSeconds: null,
          numChapters: null,
          addedAt: null,
          coverUrl: '/api/audiobooks/abc/cover',
          downloadUrl: '/api/audiobooks/abc/download',
        },
      ],
    }),
    fetchCover: async (id) => (id === 'abc' ? { buffer: COVER, contentType: 'image/jpeg' } : null),
    fetchDownloadStream: async (id) =>
      id === 'abc'
        ? {
            response: new Response(EPUB, { headers: { 'content-type': 'audio/mpeg' } }),
            body: null,
            filename: 'fake.mp3',
          }
        : null,
  };
}

describe('book library sources', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(
    ebooks: EbookLibrarySource[],
    audiobooks: AudiobookLibrarySource[],
  ): Promise<{ app: FastifyInstance; cookie: string }> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', CALIBRE_WEB_URL: '' });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-user-1',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      logger: false,
      ebookLibrarySources: createEbookLibrarySourceRegistry(ebooks),
      audiobookLibrarySources: createAudiobookLibrarySourceRegistry(audiobooks),
    });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('serves /api/books, cover and download through a registered fake ebook source', async () => {
    const { app: server, cookie } = await setup([fakeEbooks()], []);
    const list = await server.inject({ method: 'GET', url: '/api/books', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    const body = list.json<{ configured: boolean; books: Array<{ title: string }> }>();
    expect(body.configured).toBe(true);
    expect(body.books.map((b) => b.title)).toEqual(['Fake Book']);

    const cover = await server.inject({ method: 'GET', url: '/api/books/7/cover', headers: { cookie } });
    expect(cover.statusCode).toBe(200);
    expect(cover.rawPayload).toEqual(COVER);

    const dl = await server.inject({
      method: 'GET',
      url: '/api/books/7/download/epub',
      headers: { cookie },
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload).toEqual(EPUB);

    const missing = await server.inject({ method: 'GET', url: '/api/books/8/cover', headers: { cookie } });
    expect(missing.statusCode).toBe(404);
  });

  it('serves /api/audiobooks, cover and download through a registered fake audiobook source', async () => {
    const { app: server, cookie } = await setup([], [fakeAudiobooks()]);
    const list = await server.inject({ method: 'GET', url: '/api/audiobooks', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    const body = list.json<{ configured: boolean; items: Array<{ title: string }> }>();
    expect(body.items.map((i) => i.title)).toEqual(['Fake Listen']);

    const cover = await server.inject({ method: 'GET', url: '/api/audiobooks/abc/cover', headers: { cookie } });
    expect(cover.statusCode).toBe(200);
    expect(cover.rawPayload).toEqual(COVER);

    const dl = await server.inject({ method: 'GET', url: '/api/audiobooks/abc/download', headers: { cookie } });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('audio/mpeg');
    expect(dl.rawPayload).toEqual(EPUB);
  });

  it('answers the unconfigured shapes when no source is available', async () => {
    const { app: server, cookie } = await setup([fakeEbooks(false)], [fakeAudiobooks(false)]);
    const books = await server.inject({ method: 'GET', url: '/api/books?feed=new&q=x', headers: { cookie } });
    expect(books.statusCode).toBe(200);
    expect(books.json()).toMatchObject({ configured: false, feed: 'new', query: 'x', books: [] });
    const shelves = await server.inject({ method: 'GET', url: '/api/books/collections', headers: { cookie } });
    expect(shelves.json()).toMatchObject({ configured: false, shelves: [], series: [] });
    const cover = await server.inject({ method: 'GET', url: '/api/books/7/cover', headers: { cookie } });
    expect(cover.statusCode).toBe(404);
    const audio = await server.inject({ method: 'GET', url: '/api/audiobooks', headers: { cookie } });
    expect(audio.json()).toMatchObject({ configured: false, items: [], total: 0 });
    const audioDl = await server.inject({ method: 'GET', url: '/api/audiobooks/abc/download', headers: { cookie } });
    expect(audioDl.statusCode).toBe(404);
  });
});
