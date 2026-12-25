import { describe, expect, it } from 'vitest';
import { isSafePathId, isSafeUpstreamPath } from '../security/upstreamPath.js';
import { normalizeTrackseerrCoverUrl } from '../providers/trackseerr.js';

const PREFIXES = ['/api/library/', '/api/discovery/'] as const;
const COVER_PREFIXES = ['/api/covers/'] as const;

describe('isSafeUpstreamPath', () => {
  it('accepts normal paths, including query strings and dotted filenames', () => {
    expect(isSafeUpstreamPath('/api/library/99/cover', PREFIXES)).toBe(true);
    expect(isSafeUpstreamPath('/api/library/99/cover?size=300', PREFIXES)).toBe(true);
    expect(isSafeUpstreamPath('/api/discovery/a/b.v2.jpg', PREFIXES)).toBe(true);
    expect(isSafeUpstreamPath('/api/covers/100%25%20Pure.jpg', COVER_PREFIXES)).toBe(true);
    expect(isSafeUpstreamPath('/api/covers/cover?size=300&u=a@b', COVER_PREFIXES)).toBe(true);
    expect(isSafeUpstreamPath('/api/covers/cover?url=https://example.com/a.jpg', COVER_PREFIXES)).toBe(true);
  });

  it.each([
    '/api/library/../admin',
    '/api/library/%2e%2e/%2e%2e/api/admin/x',
    '/api/library/%252e%252e/x',
    '/api/library/.%2e/x',
    '/api/library/%2E%2E/x',
    '/api/library/./x',
    '/api/library//x',
    '/api/library/a\\b',
    '/api/library/%2f../x',
    '/api/library/a%5cb',
    '/api/library/%252f/x',
    '/api/library/a@b',
    '/api/library/%zz',
    '/api/library/100%25%zz',
    '/api/library/x?q=a\\b',
    '/api/library/x?q=a\nb',
    '/api/other/x',
    `/api/library/${'a'.repeat(1100)}`,
    '',
  ])('rejects %s', (p) => {
    expect(isSafeUpstreamPath(p, PREFIXES)).toBe(false);
  });

  it.each([
    '/api/covers/%252e%252e/x',
    '/api/covers/a//b',
    '/api/covers/a@b',
  ])('rejects unsafe cover path %s', (p) => {
    expect(isSafeUpstreamPath(p, COVER_PREFIXES)).toBe(false);
  });

  it('collapse check: accepted paths never normalise outside the prefix', () => {
    const url = new URL('/api/library/%2e%2e/%2e%2e/api/admin/x', 'http://h/');
    expect(url.pathname).toBe('/api/admin/x');
    expect(isSafeUpstreamPath('/api/library/%2e%2e/%2e%2e/api/admin/x', PREFIXES)).toBe(false);
  });
});

describe('isSafePathId', () => {
  it('rejects dot-only ids and accepts dotted ids', () => {
    expect(isSafePathId('..')).toBe(false);
    expect(isSafePathId('.')).toBe(false);
    expect(isSafePathId('abc.def')).toBe(true);
    expect(isSafePathId('bad!id')).toBe(false);
  });
});

describe('normalizeTrackseerrCoverUrl', () => {
  it('drops encoded dot-segment cover paths', () => {
    expect(normalizeTrackseerrCoverUrl('/api/library/%2e%2e/%2e%2e/api/admin/x')).toBeNull();
    expect(normalizeTrackseerrCoverUrl('/api/library/99/cover')).not.toBeNull();
  });
});
