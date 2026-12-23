import type { AppLinkPlatform, ServiceAppLink } from '@homelobby/shared';

export type ViewerPlatform = 'ios' | 'android' | 'desktop';

interface NavigatorLike {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly maxTouchPoints?: number;
  readonly userAgentData?: { readonly platform?: string };
}

/** Classifies the viewer's device from navigator hints; defaults to desktop. */
export function detectViewerPlatform(nav: NavigatorLike | undefined = globalThis.navigator): ViewerPlatform {
  if (!nav) {
    return 'desktop';
  }
  const uaDataPlatform = nav.userAgentData?.platform?.toLowerCase() ?? '';
  const ua = (nav.userAgent ?? '').toLowerCase();
  if (uaDataPlatform === 'android' || ua.includes('android')) {
    return 'android';
  }
  if (uaDataPlatform === 'ios' || /iphone|ipad|ipod/.test(ua)) {
    return 'ios';
  }
  // iPadOS 13+ reports as Macintosh with touch support.
  if ((nav.platform === 'MacIntel' || ua.includes('macintosh')) && (nav.maxTouchPoints ?? 0) > 1) {
    return 'ios';
  }
  return 'desktop';
}

function matches(linkPlatform: AppLinkPlatform, viewer: ViewerPlatform): boolean {
  return linkPlatform === 'any' || linkPlatform === viewer;
}

/** App links relevant to the viewer: `any` always, others only on their platform. */
export function filterAppLinksForPlatform(
  links: readonly ServiceAppLink[],
  viewer: ViewerPlatform,
): ServiceAppLink[] {
  return links.filter((link) => matches(link.platform, viewer));
}
