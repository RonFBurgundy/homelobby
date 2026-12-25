import { describe, expect, it } from 'vitest';
import { APP_LINK_SCHEMES } from '@homelobby/shared';
import { safeHref } from '../safeUrl';

describe('safeHref', () => {
  it('accepts https, http, and same-origin relative paths', () => {
    expect(safeHref('https://example.com/tickets')).toBe('https://example.com/tickets');
    expect(safeHref('http://localhost:8080/app')).toBe('http://localhost:8080/app');
    expect(safeHref('/api/x')).toBe('/api/x');
    expect(safeHref('/')).toBe('/');
    expect(safeHref('  https://example.com/path?a=1  ')).toBe('https://example.com/path?a=1');
  });

  it('rejects javascript:, data:, protocol-relative //, control chars, and empty values', () => {
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('JAVASCRIPT:alert(1)')).toBeUndefined();
    expect(safeHref(' \tjavascript:alert(1)')).toBeUndefined();
    expect(safeHref('java\tscript:alert(1)')).toBeUndefined();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(safeHref('vbscript:msgbox(1)')).toBeUndefined();
    expect(safeHref('mailto:user@example.com')).toBeUndefined();
    expect(safeHref('//evil.com/phish')).toBeUndefined();
    expect(safeHref('/\\evil.com/phish')).toBeUndefined();
    expect(safeHref('/api/x\u0000evil')).toBeUndefined();
    expect(safeHref('https://example.com/\nfoo')).toBeUndefined();
    expect(safeHref('')).toBeUndefined();
    expect(safeHref('   ')).toBeUndefined();
    expect(safeHref(null)).toBeUndefined();
    expect(safeHref(undefined)).toBeUndefined();
  });

  it('allows explicitly opted-in app-link schemes while still rejecting dangerous schemes', () => {
    expect(safeHref('plexamp://')).toBeUndefined();
    expect(safeHref('plexamp://', { extraSchemes: APP_LINK_SCHEMES })).toBe('plexamp://');
    expect(safeHref('plex://ios', { extraSchemes: APP_LINK_SCHEMES })).toBe('plex://ios');
    expect(safeHref('javascript:alert(1)', { extraSchemes: APP_LINK_SCHEMES })).toBeUndefined();
    expect(safeHref('data:text/html,hi', { extraSchemes: APP_LINK_SCHEMES })).toBeUndefined();
  });
});
