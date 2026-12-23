import { describe, expect, it } from 'vitest';
import type { ServiceAppLink } from '@homelobby/shared';
import { detectViewerPlatform, filterAppLinksForPlatform } from '../appLinkPlatform';

const links: ServiceAppLink[] = [
  { platform: 'ios', label: 'iOS', url: 'plex://' },
  { platform: 'android', label: 'Android', url: 'plex://android' },
  { platform: 'desktop', label: 'Desktop', url: 'https://app.plex.tv/desktop' },
  { platform: 'any', label: 'Any', url: 'plexamp://' },
];

describe('detectViewerPlatform', () => {
  it('detects iOS, iPadOS, Android and desktop', () => {
    expect(detectViewerPlatform({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' })).toBe('ios');
    expect(
      detectViewerPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', platform: 'MacIntel', maxTouchPoints: 5 }),
    ).toBe('ios');
    expect(detectViewerPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 14)' })).toBe('android');
    expect(detectViewerPlatform({ userAgent: 'x', userAgentData: { platform: 'Android' } })).toBe('android');
    expect(detectViewerPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', platform: 'MacIntel', maxTouchPoints: 0 })).toBe('desktop');
    expect(detectViewerPlatform({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe('desktop');
  });
});

describe('filterAppLinksForPlatform', () => {
  it('always shows any and only matching platform links', () => {
    expect(filterAppLinksForPlatform(links, 'ios').map((l) => l.label)).toEqual(['iOS', 'Any']);
    expect(filterAppLinksForPlatform(links, 'android').map((l) => l.label)).toEqual(['Android', 'Any']);
    expect(filterAppLinksForPlatform(links, 'desktop').map((l) => l.label)).toEqual(['Desktop', 'Any']);
  });
});
