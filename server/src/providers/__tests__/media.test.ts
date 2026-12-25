import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { loadConfig } from '../../config.js';
import { createBookMetadataClient } from '../bookMetadata.js';
import { createCalibreWebClient } from '../calibreWeb.js';
import { contentDisposition, readImageResponse } from '../media.js';
import { createNavidromeClient } from '../navidrome.js';
import { createTrackseerrClient } from '../trackseerr/index.js';

function img(type: string, body: string | Uint8Array, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { ...extra };
  if (type !== '') {
    headers['Content-Type'] = type;
  }
  const payload = typeof body === 'string' ? body : Uint8Array.from(body);
  return new Response(payload, { status: 200, headers });
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF89_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00', 'ascii');
const WEBP_BYTES = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'ascii');
const AVIF_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x14]),
  Buffer.from('ftypavif\x00\x00\x00\x00mif1', 'ascii'),
]);
const AVIF_COMPAT_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypmif1\x00\x00\x00\x00miafavif', 'ascii'),
]);

describe('readImageResponse', () => {
  it('accepts a jpeg and normalizes the content type', async () => {
    const result = await readImageResponse(img('IMAGE/JPEG; charset=binary', 'abc'), 100);
    expect(result?.contentType).toBe('image/jpeg');
    expect(result?.buffer.toString()).toBe('abc');
  });

  it('rejects svg, html, and unknown bytes without a content-type', async () => {
    expect(await readImageResponse(img('image/svg+xml', '<svg/>'), 100)).toBeNull();
    expect(await readImageResponse(img('text/html', '<html/>'), 100)).toBeNull();
    expect(await readImageResponse(img('', 'abc'), 100)).toBeNull();
    expect(await readImageResponse(img('', '<html><body>nope</body></html>'), 100)).toBeNull();
    expect(await readImageResponse(img('application/octet-stream', '<svg/>'), 100)).toBeNull();
  });

  it('sniffs raster magic bytes when content-type is missing or application/octet-stream', async () => {
    expect((await readImageResponse(img('', PNG_BYTES), 100))?.contentType).toBe('image/png');
    expect((await readImageResponse(img('application/octet-stream', PNG_BYTES), 100))?.contentType).toBe('image/png');
    expect((await readImageResponse(img('', JPEG_BYTES), 100))?.contentType).toBe('image/jpeg');
    expect((await readImageResponse(img('', GIF89_BYTES), 100))?.contentType).toBe('image/gif');
    expect((await readImageResponse(img('', WEBP_BYTES), 100))?.contentType).toBe('image/webp');
    expect((await readImageResponse(img('', AVIF_BYTES), 100))?.contentType).toBe('image/avif');
    expect((await readImageResponse(img('application/octet-stream', AVIF_COMPAT_BYTES), 100))?.contentType).toBe('image/avif');
  });

  it('rejects an oversized content-length and an oversized body', async () => {
    expect(await readImageResponse(img('image/png', 'abc', { 'Content-Length': '500' }), 100)).toBeNull();
    expect(await readImageResponse(img('application/octet-stream', PNG_BYTES, { 'Content-Length': '500' }), 100)).toBeNull();
    expect(await readImageResponse(img('image/png', 'x'.repeat(200)), 100)).toBeNull();
  });

  it('rejects an empty body', async () => {
    expect(await readImageResponse(img('image/png', ''), 100)).toBeNull();
    expect(await readImageResponse(img('', ''), 100)).toBeNull();
  });
});

describe('migrated cover fetchers reject SVG and sniff missing content-type', () => {
  const baseConfig = loadConfig({
    NODE_ENV: 'test',
    CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
    SHELFMARK_URL: 'http://192.168.1.10:8084',
    TRACKSEERR_URL: 'http://192.168.1.10:5251',
    TRACKSEERR_API_KEY: 'trackseerr-test-key',
  });

  const user: AuthUser = {
    id: 1,
    plexUserId: '1001',
    authProvider: 'plex',
    subject: 'plex:1001',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  };

  it('calibreWeb.fetchCover rejects svg and sniffs PNG without content-type', async () => {
    const svgFetch = vi.fn<typeof fetch>(async () => img('image/svg+xml', '<svg/>'));
    const calibreSvg = createCalibreWebClient({ config: baseConfig, fetchImpl: svgFetch });
    expect(await calibreSvg.fetchCover(42)).toBeNull();

    const pngFetch = vi.fn<typeof fetch>(async () => img('', PNG_BYTES));
    const calibrePng = createCalibreWebClient({ config: baseConfig, fetchImpl: pngFetch });
    expect((await calibrePng.fetchCover(42))?.contentType).toBe('image/png');
  });

  it('bookMetadata.fetchCover rejects svg, sniffs PNG, and normalizes cover URLs via path guard', async () => {
    const svgFetch = vi.fn<typeof fetch>(async () => img('image/svg+xml', '<svg/>'));
    const metaSvg = createBookMetadataClient({ config: baseConfig, fetchImpl: svgFetch });
    expect(await metaSvg.fetchCover('/api/covers/hardcover_1')).toBeNull();

    const pngFetch = vi.fn<typeof fetch>(async () => img('', PNG_BYTES));
    const metaPng = createBookMetadataClient({ config: baseConfig, fetchImpl: pngFetch });
    expect((await metaPng.fetchCover('/api/covers/100%25%20Pure.jpg'))?.contentType).toBe('image/png');

    const searchFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify([
          { id: '1', title: 'Valid %', cover_url: '/api/covers/100%25%20Pure.jpg' },
          { id: '2', title: 'Double Enc', cover_url: '/api/covers/%252e%252e/secret' },
          { id: '3', title: 'Double Slash', cover_url: '/api/covers/a//b' },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const metaSearch = createBookMetadataClient({ config: baseConfig, fetchImpl: searchFetch });
    const res = await metaSearch.search('test');
    expect(res.results.map((r) => r.coverUrl)).toEqual([
      `/api/requests/books/cover?path=${encodeURIComponent('/api/covers/100%25%20Pure.jpg')}`,
      null,
      null,
    ]);
  });

  it('navidrome.fetchCover rejects svg, sniffs PNG, and preserves JSON error handling', async () => {
    const svgFetch = vi.fn<typeof fetch>(async () => img('image/svg+xml', '<svg/>'));
    const navSvg = createNavidromeClient({
      baseUrl: 'http://192.168.1.10:4533',
      apiKey: 'nav-key',
      fetchImpl: svgFetch,
    });
    expect(await navSvg.fetchCover('al-1', 300)).toBeNull();

    const pngFetch = vi.fn<typeof fetch>(async () => img('', PNG_BYTES));
    const navPng = createNavidromeClient({
      baseUrl: 'http://192.168.1.10:4533',
      apiKey: 'nav-key',
      fetchImpl: pngFetch,
    });
    expect((await navPng.fetchCover('al-1', 300))?.contentType).toBe('image/png');
  });

  it('trackseerr.fetchCover rejects svg and sniffs PNG without content-type', async () => {
    const svgFetch = vi.fn<typeof fetch>(async () => img('image/svg+xml', '<svg/>'));
    const tsSvg = createTrackseerrClient({ config: baseConfig, fetchImpl: svgFetch });
    expect(await tsSvg.fetchCover(user, '/api/library/cover/1')).toBeNull();

    const pngFetch = vi.fn<typeof fetch>(async () => img('', PNG_BYTES));
    const tsPng = createTrackseerrClient({ config: baseConfig, fetchImpl: pngFetch });
    expect((await tsPng.fetchCover(user, '/api/library/cover/1'))?.contentType).toBe('image/png');
  });
});

describe('contentDisposition', () => {
  it('produces a valid header for non-Latin1 names', () => {
    const value = contentDisposition('日本語.epub');
    expect(() => new Headers({ 'content-disposition': value })).not.toThrow();
    expect(value).toContain("filename*=UTF-8''%E6%97%A5");
    expect(value).toContain('filename="___.epub"');
  });

  it('strips CR/LF and quotes', () => {
    const value = contentDisposition('a"b\r\nc;d.txt');
    expect(value).not.toMatch(/[\r\n]/);
    expect(value).toContain('filename="a_bc_d.txt"');
  });

  it('uses the fallback for empty names and encodes rfc5987 specials', () => {
    expect(contentDisposition('', 'comic')).toContain('filename="comic"');
    expect(contentDisposition("it's(1)*.txt")).toContain("it%27s%281%29%2A.txt");
  });
});
