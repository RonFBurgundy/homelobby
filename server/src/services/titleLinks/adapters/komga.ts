import { FEATURE_IDS } from '@homelobby/shared';
import type { TitleLinkAdapter } from '../types.js';
import { isSafeSegmentId, joinBaseUrl, openInLabel } from './helpers.js';

/**
 * Komga Web UI deep link: `<base>/series/<seriesId>`.
 * Upstream route source: `gotson/komga` (`komga-webui/src/router.ts`,
 * `{ path: '/series/:seriesId', name: 'browse-series' }`).
 */
export const komgaTitleLinkAdapter: TitleLinkAdapter = {
  id: 'komga',
  serviceSlugs: ['komga'],
  kinds: ['comic', 'series'],
  featureIds: [FEATURE_IDS.comics],
  build(_kind, externalId, base) {
    if (!isSafeSegmentId(externalId)) {
      return null;
    }
    return joinBaseUrl(base, `series/${encodeURIComponent(externalId)}`);
  },
  label: openInLabel,
};
