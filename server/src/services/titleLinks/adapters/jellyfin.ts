import type { TitleLinkAdapter } from '../types.js';
import { isSafeSegmentId, joinBaseUrl, openInLabel } from './helpers.js';

const MEDIA_BROWSER_KINDS = ['movie', 'tv', 'series', 'music', 'album', 'item'] as const;

function buildMediaBrowserUrl(externalId: string, base: URL): URL | null {
  if (!isSafeSegmentId(externalId)) {
    return null;
  }
  return joinBaseUrl(base, `web/#/details?id=${encodeURIComponent(externalId)}`);
}

/**
 * Jellyfin Web deep link: `<base>/web/#/details?id=<itemId>`.
 * Upstream route source: `jellyfin/jellyfin-web` (`src/apps/stable/routes/legacyRoutes/user.ts`,
 * `/details` route served under `/web/#/`). Item ids come from the Jellyfin library index
 * (`library_title_index` / `library_external_refs`).
 */
export const jellyfinTitleLinkAdapter: TitleLinkAdapter = {
  id: 'jellyfin',
  serviceSlugs: ['jellyfin'],
  kinds: MEDIA_BROWSER_KINDS,
  build(_kind, externalId, base) {
    return buildMediaBrowserUrl(externalId, base);
  },
  label: openInLabel,
};

/**
 * Emby Web deep link: `<base>/web/#/details?id=<itemId>`.
 * Upstream route source: `MediaBrowser/Emby` web client (`/web/#/details?id=<itemId>`).
 * Item ids come from the Emby library index (`library_title_index` / `library_external_refs`).
 */
export const embyTitleLinkAdapter: TitleLinkAdapter = {
  id: 'emby',
  serviceSlugs: ['emby'],
  kinds: MEDIA_BROWSER_KINDS,
  build(_kind, externalId, base) {
    return buildMediaBrowserUrl(externalId, base);
  },
  label: openInLabel,
};
