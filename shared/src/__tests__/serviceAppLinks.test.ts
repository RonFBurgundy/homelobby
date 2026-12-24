import { describe, expect, it } from 'vitest';
import { APP_LINK_SCHEMES, ServiceAppLinkSchema, isNonPublicAppLinkHost, isNonPublicUrl, validateAppLinkUrl } from '../serviceAppLinks.js';
import { launchLinkVisibleToUsers } from '../index.js';

describe('validateAppLinkUrl', () => {
  it.each(APP_LINK_SCHEMES.map((scheme) => `${scheme}//open?x=1`))('accepts %s', (url) => {
    expect(validateAppLinkUrl(url).ok).toBe(true);
  });

  it.each([
    'https://apps.apple.com/app/plex/id383457673',
    'https://play.google.com/store/apps/details?id=com.plexapp.android',
    'https://app.plex.tv/desktop',
  ])('accepts allowlisted https %s', (url) => {
    expect(validateAppLinkUrl(url).ok).toBe(true);
  });

  it('accepts the service own public host only when provided', () => {
    expect(validateAppLinkUrl('https://media.example.com/app').ok).toBe(false);
    expect(validateAppLinkUrl('https://media.example.com/app', 'media.example.com').ok).toBe(true);
  });

  it.each([
    'http://apps.apple.com/app/x',
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'ftp://apps.apple.com/x',
    'notascheme:foo',
    'not a url',
    'plex://user:pw@host',
    'https://user:pw@apps.apple.com/x',
    'plex://a\nb',
    'plex://a\u0000b',
    'https://192.168.1.5/app',
    'https://10.0.0.2/app',
    'https://127.0.0.1/app',
    'https://172.20.1.1/app',
    'https://169.254.169.254/x',
    'https://[::1]/x',
    'https://plex.local/x',
    'https://nas/x',
    'https://localhost/x',
    'https://evil.example.org/x',
  ])('rejects %s', (url) => {
    expect(validateAppLinkUrl(url, 'media.example.com').ok).toBe(false);
  });

  it('rejects the own host when it is itself a LAN host', () => {
    expect(validateAppLinkUrl('https://nas.local/app', 'nas.local').ok).toBe(false);
  });
});

describe('ServiceAppLinkSchema', () => {
  it('parses a valid link and rejects bad platform/scheme', () => {
    expect(ServiceAppLinkSchema.safeParse({ platform: 'ios', label: 'Plex', url: 'plex://' }).success).toBe(true);
    expect(ServiceAppLinkSchema.safeParse({ platform: 'tv', label: 'Plex', url: 'plex://' }).success).toBe(false);
    expect(ServiceAppLinkSchema.safeParse({ platform: 'any', label: 'X', url: 'javascript:alert(1)' }).success).toBe(false);
    expect(ServiceAppLinkSchema.safeParse({ platform: 'any', label: '', url: 'plex://' }).success).toBe(false);
  });
});

describe('launch link visibility rule', () => {
  it.each([
    ['auto', 'http://192.168.1.10:5055', false],
    ['auto', 'http://100.101.102.103:80', false],
    ['auto', 'http://unraid:5055', false],
    ['auto', 'https://nas.tailnet.ts.net', false],
    ['auto', 'https://seerr.example.com', true],
    ['shown', 'http://192.168.1.10:5055', true],
    ['hidden', 'https://seerr.example.com', false],
  ] as const)('%s + %s -> visible=%s', (visibility, url, expected) => {
    expect(launchLinkVisibleToUsers(visibility, url)).toBe(expected);
  });

  it('treats .ts.net hosts and unparseable URLs as non-public', () => {
    expect(isNonPublicAppLinkHost('box.tail1234.ts.net')).toBe(true);
    expect(isNonPublicUrl('https://box.tail1234.ts.net')).toBe(true);
    expect(isNonPublicUrl('not a url')).toBe(true);
    expect(isNonPublicUrl('https://seerr.example.com/x')).toBe(false);
  });
});
