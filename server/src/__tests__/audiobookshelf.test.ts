import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AudiobookCollectionsResponseSchema,
  AudiobooksResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createAudiobookshelfClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

function makeAuthConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    AUDIOBOOKSHELF_URL: 'http://192.168.1.11:13378',
    AUDIOBOOKSHELF_API_KEY: 'super-secret-abs-token',
    ...overrides,
  });
}

describe('Audiobookshelf provider', () => {
  it('returns configured:false when URL or API key is empty', async () => {
    const noUrl = createAudiobookshelfClient({
      config: loadConfig({
        NODE_ENV: 'test',
        AUDIOBOOKSHELF_URL: '',
        AUDIOBOOKSHELF_API_KEY: 'token',
      }),
    });
    expect(noUrl.isConfigured()).toBe(false);
    await expect(noUrl.listAudiobooks()).resolves.toEqual({
      configured: false,
      items: [],
      total: 0,
    });

    const noKey = createAudiobookshelfClient({
      config: loadConfig({
        NODE_ENV: 'test',
        AUDIOBOOKSHELF_URL: 'http://192.168.1.11:13378',
        AUDIOBOOKSHELF_API_KEY: '',
      }),
    });
    expect(noKey.isConfigured()).toBe(false);
    await expect(noKey.listAudiobooks()).resolves.toEqual({
      configured: false,
      items: [],
      total: 0,
    });
  });

  it('listItemsPage pages every book library with limit and page and flags more pages', async () => {
    const entry = (id: string, title: string) => ({
      id,
      libraryId: 'lib-1',
      media: { metadata: { title, authorName: 'Au' } },
    });
    const urls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      urls.push(url);
      if (url.endsWith('/api/libraries')) {
        return new Response(JSON.stringify({ libraries: [{ id: 'lib-1', mediaType: 'book' }] }), {
          status: 200,
        });
      }
      const page = new URL(url).searchParams.get('page');
      const results = page === '0' ? [entry('i1', 'One'), entry('i2', 'Two')] : [entry('i3', 'Three')];
      return new Response(JSON.stringify({ results }), { status: 200 });
    });
    const client = createAudiobookshelfClient({ config: makeAuthConfig(), fetchImpl: mockFetch });
    const first = await client.listItemsPage?.({ page: 0, limit: 2 });
    expect(first?.items.map((i) => i.id)).toEqual(['i1', 'i2']);
    expect(first?.hasMore).toBe(true);
    const second = await client.listItemsPage?.({ page: 1, limit: 2 });
    expect(second?.items.map((i) => i.id)).toEqual(['i3']);
    expect(second?.hasMore).toBe(false);
    expect(urls.some((u) => u.includes('/items?limit=2&page=1'))).toBe(true);
  });

  it('listItemsPage propagates upstream failures so an index rebuild keeps old rows', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/libraries')) {
        return new Response(JSON.stringify({ libraries: [{ id: 'lib-1', mediaType: 'book' }] }), {
          status: 200,
        });
      }
      return new Response('nope', { status: 500 });
    });
    const client = createAudiobookshelfClient({ config: makeAuthConfig(), fetchImpl: mockFetch });
    await expect(client.listItemsPage?.({ page: 0 })).rejects.toThrow();
  });

  it('rejects SSRF-unsafe AUDIOBOOKSHELF_URL', async () => {
    const badClient = createAudiobookshelfClient({
      config: makeAuthConfig({ AUDIOBOOKSHELF_URL: 'http://169.254.169.254' }),
    });
    await expect(badClient.listAudiobooks()).rejects.toThrow(/Invalid AUDIOBOOKSHELF_URL/);
  });

  it('fetches book libraries, normalizes items, deduplicates, and supports search', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer super-secret-abs-token');
      expect(init?.redirect).toBe('manual');

      if (url.endsWith('/api/libraries')) {
        return new Response(
          JSON.stringify({
            libraries: [
              { id: 'lib-books-1', mediaType: 'book' },
              { id: 'lib-podcasts', mediaType: 'podcast' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/api/libraries/lib-books-1/search?q=hail')) {
        return new Response(
          JSON.stringify({
            book: [
              {
                libraryItem: {
                  id: 'ab_101',
                  libraryId: 'lib-books-1',
                  addedAt: 1700000000000,
                  media: {
                    duration: 58200.5,
                    numChapters: 30,
                    metadata: {
                      title: 'Project Hail Mary',
                      subtitle: 'A Novel',
                      authorName: 'Andy Weir',
                      narratorName: 'Ray Porter',
                      seriesName: null,
                      publishedYear: '2021',
                      description: 'Ryland Grace wakes up alone.',
                      genres: ['Sci-Fi', 'Thriller'],
                    },
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/api/libraries/lib-books-1/items')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'ab_101',
                libraryId: 'lib-books-1',
                addedAt: 1700000000000,
                media: {
                  duration: 58200.5,
                  numChapters: 30,
                  metadata: {
                    title: 'Project Hail Mary',
                    subtitle: null,
                    authorName: 'Andy Weir',
                    narratorName: 'Ray Porter',
                    publishedYear: '2021',
                    description: 'Sci-fi survival.',
                    genres: ['Sci-Fi'],
                  },
                },
              },
              {
                id: 'ab_102',
                libraryId: 'lib-books-1',
                addedAt: 1710000000000,
                media: {
                  duration: 43200,
                  numChapters: 22,
                  metadata: {
                    title: 'Dune',
                    subtitle: null,
                    authorName: 'Frank Herbert',
                    narratorName: 'Scott Brick, Orlagh Cassidy',
                    seriesName: 'Dune Chronicles #1',
                    publishedYear: 1965,
                    description: 'Arrakis.',
                    genres: ['Sci-Fi', 'Classic'],
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    });

    const client = createAudiobookshelfClient({
      config: makeAuthConfig(),
      fetchImpl: mockFetch,
    });

    const listed = await client.listAudiobooks({ sort: 'newest', limit: 10 });
    expect(listed.configured).toBe(true);
    expect(listed.total).toBe(2);
    expect(listed.items.map((i) => i.id)).toEqual(['ab_102', 'ab_101']);
    expect(listed.items[0]).toMatchObject({
      id: 'ab_102',
      libraryId: 'lib-books-1',
      title: 'Dune',
      authors: ['Frank Herbert'],
      narrators: ['Scott Brick', 'Orlagh Cassidy'],
      seriesName: 'Dune Chronicles #1',
      publishedYear: '1965',
      durationSeconds: 43200,
      numChapters: 22,
      coverUrl: '/api/audiobooks/ab_102/cover',
      downloadUrl: '/api/audiobooks/ab_102/download?title=Dune&authors=Frank+Herbert',
    });

    const searched = await client.listAudiobooks({ q: 'hail', limit: 5 });
    expect(searched.items).toHaveLength(1);
    expect(searched.items[0]?.title).toBe('Project Hail Mary');
  });

  it('streams a body slower than the headers timeout', async () => {
    vi.useFakeTimers();
    try {
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      let capturedSignal: AbortSignal | undefined;

      const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
        capturedSignal = init?.signal ?? undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => controller.enqueue(encoder.encode('part-1-')), 20_000);
            setTimeout(() => controller.enqueue(encoder.encode('part-2-')), 40_000);
            setTimeout(() => {
              controller.enqueue(encoder.encode('part-3'));
              controller.close();
            }, 60_000);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'application/zip' },
        });
      });

      const client = createAudiobookshelfClient({
        config: makeAuthConfig(),
        fetchImpl: mockFetch,
      });

      const payload = await client.fetchDownloadStream('item_slow');
      expect(payload).not.toBeNull();
      expect(payload?.body).not.toBeNull();

      const reader = payload!.body!.getReader();
      let result = '';
      const readAll = (async () => {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          result += decoder.decode(value, { stream: true });
        }
        result += decoder.decode();
      })();

      await vi.advanceTimersByTimeAsync(20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      await readAll;

      expect(result).toBe('part-1-part-2-part-3');
      expect(capturedSignal?.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts when headers do not arrive within 30s', async () => {
    vi.useFakeTimers();
    try {
      const mockFetch = vi.fn<typeof fetch>((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason ?? new Error('Aborted'));
            return;
          }
          signal?.addEventListener(
            'abort',
            () => {
              reject(signal.reason ?? new Error('Aborted'));
            },
            { once: true },
          );
        });
      });

      const client = createAudiobookshelfClient({
        config: makeAuthConfig(),
        fetchImpl: mockFetch,
      });

      const pending = client.fetchDownloadStream('item_hang_headers');
      const assertion = expect(pending).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('errors the body after the idle timeout', async () => {
    vi.useFakeTimers();
    try {
      const encoder = new TextEncoder();
      let capturedSignal: AbortSignal | undefined;

      const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
        capturedSignal = init?.signal ?? undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('first-chunk'));
            // Intentionally never enqueue another chunk or close
          },
        });
        return new Response(stream, { status: 200 });
      });

      const client = createAudiobookshelfClient({
        config: makeAuthConfig(),
        fetchImpl: mockFetch,
      });

      const payload = await client.fetchDownloadStream('item_stall');
      const reader = payload!.body!.getReader();

      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(new TextDecoder().decode(first.value)).toBe('first-chunk');

      const secondRead = reader.read();
      const assertion = expect(secondRead).rejects.toThrow('Audiobookshelf download stalled');
      await vi.advanceTimersByTimeAsync(120_000);
      await assertion;
      expect(capturedSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts upstream when the caller signal aborts', async () => {
    const encoder = new TextEncoder();
    let capturedSignal: AbortSignal | undefined;

    const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('chunk-1'));
        },
      });
      return new Response(stream, { status: 200 });
    });

    const client = createAudiobookshelfClient({
      config: makeAuthConfig(),
      fetchImpl: mockFetch,
    });

    const callerController = new AbortController();
    const payload = await client.fetchDownloadStream('item_abort', {
      signal: callerController.signal,
    });
    expect(capturedSignal?.aborted).toBe(false);

    callerController.abort(new Error('Client disconnected'));
    expect(capturedSignal?.aborted).toBe(true);

    await payload!.body!.cancel();
  });
});

describe('Audiobookshelf routes', () => {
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

  async function setupApp(configOverrides: Record<string, string> = {}, fetchImpl?: typeof fetch) {
    const config = makeAuthConfig(configOverrides);
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-abs-user',
      username: 'listener',
      email: 'listener@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, {
      userId: user.id,
      sessionSecret: config.sessionSecret,
      ttlDays: 7,
    });

    const audiobookshelf = createAudiobookshelfClient({
      config,
      fetchImpl,
    });

    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      audiobookshelf,
    });

    return {
      app,
      cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    };
  }

  it('requires authentication on all audiobooks endpoints', async () => {
    const { app: server } = await setupApp();

    const listRes = await server.inject({ method: 'GET', url: '/api/audiobooks' });
    expect(listRes.statusCode).toBe(401);

    const coverRes = await server.inject({ method: 'GET', url: '/api/audiobooks/ab_1/cover' });
    expect(coverRes.statusCode).toBe(401);

    const dlRes = await server.inject({ method: 'GET', url: '/api/audiobooks/ab_1/download' });
    expect(dlRes.statusCode).toBe(401);
  });

  it('returns { configured: false, items: [], total: 0 } when unconfigured', async () => {
    const { app: server, cookie } = await setupApp({
      AUDIOBOOKSHELF_URL: '',
      AUDIOBOOKSHELF_API_KEY: '',
    });

    const res = await server.inject({
      method: 'GET',
      url: '/api/audiobooks',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(AudiobooksResponseSchema.parse(res.json())).toEqual({
      configured: false,
      items: [],
      total: 0,
    });
  });

  it('proxies catalog, search, cover, and download without leaking upstream URL or API key', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/libraries')) {
        return new Response(
          JSON.stringify({ libraries: [{ id: 'lib1', mediaType: 'book' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/libraries/lib1/items')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'item_abc-123',
                libraryId: 'lib1',
                addedAt: 1715000000000,
                media: {
                  duration: 36000,
                  numChapters: 12,
                  metadata: {
                    title: 'The Hobbit',
                    authorName: 'J.R.R. Tolkien',
                    narratorName: 'Andy Serkis',
                    publishedYear: '1937',
                    description: 'In a hole in the ground.',
                    genres: ['Fantasy'],
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/libraries/lib1/search?q=hobbit')) {
        return new Response(
          JSON.stringify({
            book: [
              {
                libraryItem: {
                  id: 'item_abc-123',
                  libraryId: 'lib1',
                  addedAt: 1715000000000,
                  media: {
                    duration: 36000,
                    numChapters: 12,
                    metadata: {
                      title: 'The Hobbit',
                      authorName: 'J.R.R. Tolkien',
                    },
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/items/item_abc-123/cover')) {
        return new Response(Buffer.from('fake-jpeg-bytes'), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (url.endsWith('/api/items/item_abc-123/download')) {
        return new Response(Buffer.from('fake-audiobook-zip'), {
          status: 200,
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': 'attachment; filename="The Hobbit.zip"',
          },
        });
      }
      if (url.endsWith('/api/items/item_jp/download')) {
        return new Response(Buffer.from('fake-audiobook-zip'), {
          status: 200,
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('日本語.zip')}`,
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookie } = await setupApp({}, mockFetch);

    // 1. Catalog list
    const listRes = await server.inject({
      method: 'GET',
      url: '/api/audiobooks?sort=title&limit=10',
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const bodyText = listRes.body;
    expect(bodyText).not.toContain('192.168.1.11');
    expect(bodyText).not.toContain('super-secret-abs-token');

    const parsed = AudiobooksResponseSchema.parse(listRes.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.coverUrl).toBe('/api/audiobooks/item_abc-123/cover');
    expect(parsed.items[0]?.downloadUrl).toBe(
      '/api/audiobooks/item_abc-123/download?title=The+Hobbit&authors=J.R.R.+Tolkien',
    );

    // 2. Search query
    const searchRes = await server.inject({
      method: 'GET',
      url: '/api/audiobooks?q=hobbit',
      headers: { cookie },
    });
    expect(searchRes.statusCode).toBe(200);
    expect(searchRes.json().items).toHaveLength(1);

    // 3. Cover proxy
    const coverRes = await server.inject({
      method: 'GET',
      url: '/api/audiobooks/item_abc-123/cover',
      headers: { cookie },
    });
    expect(coverRes.statusCode).toBe(200);
    expect(coverRes.headers['content-type']).toBe('image/jpeg');
    expect(coverRes.headers['cache-control']).toBe(
      'private, max-age=86400, stale-while-revalidate=604800',
    );
    const etag = coverRes.headers['etag'];
    expect(etag).toMatch(/^W\/"/);
    expect(coverRes.body).toBe('fake-jpeg-bytes');

    const notModified = await server.inject({
      method: 'GET',
      url: '/api/audiobooks/item_abc-123/cover',
      headers: { cookie, 'if-none-match': String(etag) },
    });
    expect(notModified.statusCode).toBe(304);

    // 4. Download proxy
    const downloadRes = await server.inject({
      method: 'GET',
      url: '/api/audiobooks/item_abc-123/download',
      headers: { cookie },
    });
    expect(downloadRes.statusCode).toBe(200);
    expect(downloadRes.headers['content-type']).toBe('application/zip');
    expect(downloadRes.headers['content-disposition']).toBe(
      `attachment; filename="The Hobbit.zip"; filename*=UTF-8''The%20Hobbit.zip`,
    );

    // Non-Latin1 filenames must not break the response header.
    const jpRes = await server.inject({
      method: 'GET',
      url: '/api/audiobooks/item_jp/download',
      headers: { cookie },
    });
    expect(jpRes.statusCode).toBe(200);
    expect(String(jpRes.headers['content-disposition'])).toContain("filename*=UTF-8''%E6%97%A5");
    expect(downloadRes.headers['cache-control']).toBe('private, no-store');
    expect(downloadRes.body).toBe('fake-audiobook-zip');

    // 5. Invalid :id rejection (400)
    const badCover = await server.inject({
      method: 'GET',
      url: '/api/audiobooks/bad%20id!/cover',
      headers: { cookie },
    });
    expect(badCover.statusCode).toBe(400);

    const badDownload = await server.inject({
      method: 'GET',
      url: '/api/audiobooks/..%2Fsecret/download',
      headers: { cookie },
    });
    expect(badDownload.statusCode).toBe(400);
  });

  it('returns Audiobookshelf collections and series with normalized AudiobookItem entries', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      expect(init?.redirect).toBe('manual');

      if (url.endsWith('/api/libraries')) {
        return new Response(
          JSON.stringify({
            libraries: [
              { id: 'lib1', mediaType: 'book' },
              { id: 'lib-pod', mediaType: 'podcast' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/libraries/lib1/collections')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'col-2',
                name: 'Road Trip',
                description: 'Great long drives',
                books: [
                  {
                    id: 'ab_201',
                    libraryId: 'lib1',
                    addedAt: 1715000000000,
                    media: {
                      duration: 50000,
                      numChapters: 20,
                      metadata: {
                        title: 'Project Hail Mary',
                        authorName: 'Andy Weir',
                        narratorName: 'Ray Porter',
                        publishedYear: '2021',
                      },
                    },
                  },
                ],
              },
              {
                id: 'col-1',
                name: 'Classics',
                description: null,
                books: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/libraries/lib1/series?limit=100')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'ser-1',
                name: 'The Expanse',
                description: 'Space opera series',
                books: [
                  {
                    id: 'ab_301',
                    libraryId: 'lib1',
                    addedAt: 1716000000000,
                    media: {
                      duration: 72000,
                      numChapters: 55,
                      metadata: {
                        title: 'Leviathan Wakes',
                        authorName: 'James S. A. Corey',
                        narratorName: 'Jefferson Mays',
                        seriesName: 'The Expanse #1',
                        publishedYear: 2011,
                      },
                    },
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookie } = await setupApp({}, mockFetch);

    // Requires auth
    const unauthRes = await server.inject({ method: 'GET', url: '/api/audiobooks/collections' });
    expect(unauthRes.statusCode).toBe(401);

    const res = await server.inject({
      method: 'GET',
      url: '/api/audiobooks/collections',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('192.168.1.11');
    expect(res.body).not.toContain('super-secret-abs-token');

    const parsed = AudiobookCollectionsResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    // Sorted alphabetically by name
    expect(parsed.collections.map((c) => c.name)).toEqual(['Classics', 'Road Trip']);
    expect(parsed.collections[1]).toMatchObject({
      id: 'col-2',
      kind: 'collection',
      name: 'Road Trip',
      description: 'Great long drives',
      itemCount: 1,
    });
    expect(parsed.collections[1]?.items[0]).toMatchObject({
      id: 'ab_201',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      narrators: ['Ray Porter'],
      coverUrl: '/api/audiobooks/ab_201/cover',
      downloadUrl: '/api/audiobooks/ab_201/download?title=Project+Hail+Mary&authors=Andy+Weir',
    });

    expect(parsed.series).toHaveLength(1);
    expect(parsed.series[0]).toMatchObject({
      id: 'ser-1',
      kind: 'series',
      name: 'The Expanse',
      description: 'Space opera series',
      itemCount: 1,
    });
    expect(parsed.series[0]?.items[0]).toMatchObject({
      id: 'ab_301',
      title: 'Leviathan Wakes',
      seriesName: 'The Expanse #1',
      publishedYear: '2011',
    });
  });
});
