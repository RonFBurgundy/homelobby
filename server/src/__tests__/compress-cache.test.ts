import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createAudiobookshelfClient, createCalibreWebClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('HTTP compression and static caching', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;
  let tempDir: string | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  function createTempDist(): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'homelobby-dist-'));
    mkdirSync(path.join(dir, 'assets'), { recursive: true });
    writeFileSync(
      path.join(dir, 'index.html'),
      '<!doctype html><html><body><div id="root"></div></body></html>',
    );
    writeFileSync(
      path.join(dir, 'assets', 'index-abc123.js'),
      `console.log(${JSON.stringify('x'.repeat(2048))});`,
    );
    // Larger than 1024 bytes so we verify raster images are never compressed
    writeFileSync(path.join(dir, 'assets', 'logo.png'), Buffer.alloc(2048, 0x89));
    writeFileSync(path.join(dir, 'manifest.webmanifest'), '{"name":"Home Lobby"}');
    writeFileSync(path.join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
    return dir;
  }

  it('compresses JSON above threshold with br/gzip and skips JSON below threshold', async () => {
    const config = loadConfig({ NODE_ENV: 'test' });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    const largePayload = { items: Array.from({ length: 60 }, (_, i) => ({ id: i, name: `item-${i}` })) };
    app.get('/api/test-large-json', async () => largePayload);

    // Below threshold (< 1024 bytes): /api/health
    const smallRes = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { 'accept-encoding': 'br, gzip' },
    });
    expect(smallRes.statusCode).toBe(200);
    expect(smallRes.headers['content-encoding']).toBeUndefined();

    // Above threshold (> 1024 bytes) with br
    const brRes = await app.inject({
      method: 'GET',
      url: '/api/test-large-json',
      headers: { 'accept-encoding': 'br, gzip' },
    });
    expect(brRes.statusCode).toBe(200);
    expect(brRes.headers['content-encoding']).toBe('br');
    const decompressedBr = zlib.brotliDecompressSync(brRes.rawPayload).toString('utf8');
    expect(JSON.parse(decompressedBr)).toEqual(largePayload);

    // Above threshold with gzip only
    const gzipRes = await app.inject({
      method: 'GET',
      url: '/api/test-large-json',
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(gzipRes.statusCode).toBe(200);
    expect(gzipRes.headers['content-encoding']).toBe('gzip');
    const decompressedGzip = zlib.gunzipSync(gzipRes.rawPayload).toString('utf8');
    expect(JSON.parse(decompressedGzip)).toEqual(largePayload);
  });

  it('sets immutable caching on /assets/, no-cache on index.html/SPA/sw.js, and 1d on root assets', async () => {
    tempDir = createTempDist();
    const config = loadConfig({
      NODE_ENV: 'test',
      FRONTEND_DIST_DIR: tempDir,
    });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    // Fingerprinted JS under /assets/
    const assetRes = await app.inject({
      method: 'GET',
      url: '/assets/index-abc123.js',
      headers: { 'accept-encoding': 'br' },
    });
    expect(assetRes.statusCode).toBe(200);
    expect(assetRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(assetRes.headers.etag).toBeTruthy();
    expect(assetRes.headers['content-encoding']).toBe('br');

    // Raster image under /assets/ -> immutable, NOT compressed
    const pngRes = await app.inject({
      method: 'GET',
      url: '/assets/logo.png',
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(pngRes.statusCode).toBe(200);
    expect(pngRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(pngRes.headers['content-encoding']).toBeUndefined();

    // Root index.html -> no-cache
    const rootRes = await app.inject({ method: 'GET', url: '/' });
    expect(rootRes.statusCode).toBe(200);
    expect(rootRes.headers['cache-control']).toBe('no-cache');
    expect(rootRes.headers.etag).toBeTruthy();

    // Unknown SPA route -> no-cache + serves index.html
    const spaRes = await app.inject({ method: 'GET', url: '/library/books/42' });
    expect(spaRes.statusCode).toBe(200);
    expect(spaRes.headers['cache-control']).toBe('no-cache');
    expect(spaRes.body).toContain('<div id="root"></div>');

    // Root manifest -> 86400
    const manifestRes = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
    expect(manifestRes.statusCode).toBe(200);
    expect(manifestRes.headers['cache-control']).toBe('public, max-age=86400');
    expect(manifestRes.headers.etag).toBeTruthy();

    // Service worker -> no-cache
    const swRes = await app.inject({ method: 'GET', url: '/sw.js' });
    expect(swRes.statusCode).toBe(200);
    expect(swRes.headers['cache-control']).toBe('no-cache');
  });

  it('never compresses book downloads, audiobook downloads, cover images, SSE, or 206 range responses', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
      AUDIOBOOKSHELF_URL: 'http://192.168.1.11:13378',
      AUDIOBOOKSHELF_API_KEY: 'test-abs-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-user-1',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const sessionCookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

    const largeEpub = Buffer.alloc(4096, 0x50);
    const largeJpeg = Buffer.alloc(4096, 0xff);
    const largeAudio = Buffer.alloc(4096, 0x49);

    const mockCalibreFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/opds/cover/42')) {
        return new Response(largeJpeg, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      if (url.includes('/opds/download/42/epub/')) {
        return new Response(largeEpub, {
          status: 200,
          headers: {
            'content-type': 'application/epub+zip',
            'content-disposition': 'attachment; filename="Dune.epub"',
            'content-length': String(largeEpub.length),
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const mockAbsFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/items/1/download')) {
        return new Response(largeAudio, {
          status: 200,
          headers: {
            'content-type': 'audio/mpeg',
            'content-disposition': 'attachment; filename="book.mp3"',
            'content-length': String(largeAudio.length),
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const calibreWeb = createCalibreWebClient({ config, fetchImpl: mockCalibreFetch });
    const audiobookshelf = createAudiobookshelfClient({ config, fetchImpl: mockAbsFetch });

    app = await buildApp({
      config,
      db,
      calibreWeb,
      audiobookshelf,
      logger: false,
      startBackgroundWorkers: false,
    });

    app.get('/api/test-sse', async (_req, reply) => {
      return reply.type('text/event-stream').send(`data: ${'a'.repeat(2048)}\n\n`);
    });

    app.get('/api/test-range', async (_req, reply) => {
      const slice = Buffer.alloc(2048, 0x41);
      return reply
        .code(206)
        .header('Content-Type', 'text/plain')
        .header('Content-Range', 'bytes 0-2047/4096')
        .header('Content-Length', String(slice.length))
        .send(slice);
    });

    const bookRes = await app.inject({
      method: 'GET',
      url: '/api/books/42/download/epub',
      headers: { cookie: sessionCookie, 'accept-encoding': 'gzip, br' },
    });
    expect(bookRes.statusCode).toBe(200);
    expect(bookRes.headers['content-encoding']).toBeUndefined();
    expect(bookRes.rawPayload).toEqual(largeEpub);

    const coverRes = await app.inject({
      method: 'GET',
      url: '/api/books/42/cover',
      headers: { cookie: sessionCookie, 'accept-encoding': 'gzip, br' },
    });
    expect(coverRes.statusCode).toBe(200);
    expect(coverRes.headers['content-encoding']).toBeUndefined();
    expect(coverRes.rawPayload).toEqual(largeJpeg);

    const audioRes = await app.inject({
      method: 'GET',
      url: '/api/audiobooks/1/download',
      headers: { cookie: sessionCookie, 'accept-encoding': 'gzip, br' },
    });
    expect(audioRes.statusCode).toBe(200);
    expect(audioRes.headers['content-encoding']).toBeUndefined();
    expect(audioRes.headers['content-length']).toBe(String(largeAudio.length));
    expect(audioRes.rawPayload).toEqual(largeAudio);

    const sseRes = await app.inject({
      method: 'GET',
      url: '/api/test-sse',
      headers: { 'accept-encoding': 'gzip, br' },
    });
    expect(sseRes.statusCode).toBe(200);
    expect(sseRes.headers['content-encoding']).toBeUndefined();

    const rangeRes = await app.inject({
      method: 'GET',
      url: '/api/test-range',
      headers: { 'accept-encoding': 'gzip, br', range: 'bytes=0-2047' },
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers['content-encoding']).toBeUndefined();
    expect(rangeRes.headers['content-length']).toBe('2048');
    expect(rangeRes.headers['content-range']).toBe('bytes 0-2047/4096');
  });
});
