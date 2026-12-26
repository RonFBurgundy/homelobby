import { FEATURE_IDS } from '@homelobby/shared';
import type { TitleLinkAdapter } from '../types.js';
import { isPositiveIntId, joinBaseUrl, openInLabel } from './helpers.js';

/**
 * Seerr / Overseerr / Jellyseerr deep links: `<base>/movie/<tmdbId>` and `<base>/tv/<tmdbId>`.
 * Upstream route source: `seerr-team/seerr` (and `sct/overseerr`, `Fallenbagel/jellyseerr`),
 * Next.js pages `src/pages/movie/[movieId]/index.tsx` and `src/pages/tv/[tvId]/index.tsx`.
 * Visibility follows the launchpad service's launch-link rule (admin-only unless the service
 * link is public or explicitly set to `shown`).
 */
export const seerrTitleLinkAdapter: TitleLinkAdapter = {
  id: 'seerr',
  serviceSlugs: ['seerr', 'overseerr', 'jellyseerr'],
  kinds: ['movie', 'tv'],
  featureIds: [FEATURE_IDS.moviesTv],
  build(kind, externalId, base) {
    if ((kind !== 'movie' && kind !== 'tv') || !isPositiveIntId(externalId)) {
      return null;
    }
    return joinBaseUrl(base, `${kind}/${externalId}`);
  },
  label: openInLabel,
};
