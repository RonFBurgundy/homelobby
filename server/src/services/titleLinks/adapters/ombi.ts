import { FEATURE_IDS } from '@homelobby/shared';
import type { TitleLinkAdapter } from '../types.js';
import { isPositiveIntId, joinBaseUrl, openInLabel } from './helpers.js';

/**
 * Ombi Web UI deep link for movies: `<base>/details/movie/<tmdbId>`.
 * Upstream route source: `Ombi-app/Ombi` (`src/Ombi/ClientApp/src/app/media-details/`,
 * Angular route `/details/movie/:movieDbId`).
 * TV (`/details/tv/:id`) is omitted because older Ombi versions expect a TVDB id while
 * HomeLobby tracks TMDB ids.
 */
export const ombiTitleLinkAdapter: TitleLinkAdapter = {
  id: 'ombi',
  serviceSlugs: ['ombi'],
  kinds: ['movie'],
  featureIds: [FEATURE_IDS.moviesTv],
  build(kind, externalId, base) {
    if (kind !== 'movie' || !isPositiveIntId(externalId)) {
      return null;
    }
    return joinBaseUrl(base, `details/movie/${externalId}`);
  },
  label: openInLabel,
};
