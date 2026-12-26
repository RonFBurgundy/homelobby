import { FEATURE_IDS } from '@homelobby/shared';
import type { TitleLinkAdapter } from '../types.js';
import { isSafeSegmentId, joinBaseUrl, openInLabel } from './helpers.js';

/**
 * Audiobookshelf Web deep link: `<base>/item/<libraryItemId>` (audiobooks and podcasts).
 * Upstream route source: `advplyr/audiobookshelf` (`client/pages/item/_id/index.vue` -> `/item/:id`).
 */
export const audiobookshelfTitleLinkAdapter: TitleLinkAdapter = {
  id: 'audiobookshelf',
  serviceSlugs: ['audiobookshelf'],
  kinds: ['audiobook', 'podcast', 'item'],
  featureIds: [FEATURE_IDS.audiobooks, FEATURE_IDS.podcasts],
  featureIdsForKind(kind) {
    if (kind === 'audiobook') return [FEATURE_IDS.audiobooks];
    if (kind === 'podcast') return [FEATURE_IDS.podcasts];
    return [FEATURE_IDS.audiobooks, FEATURE_IDS.podcasts];
  },
  build(_kind, externalId, base) {
    if (!isSafeSegmentId(externalId)) {
      return null;
    }
    return joinBaseUrl(base, `item/${encodeURIComponent(externalId)}`);
  },
  label: openInLabel,
};
