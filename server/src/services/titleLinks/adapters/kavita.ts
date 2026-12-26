import { FEATURE_IDS } from '@homelobby/shared';
import type { TitleLinkAdapter } from '../types.js';
import { isNonNegativeIntId, joinBaseUrl, openInLabel } from './helpers.js';

/**
 * Kavita Web UI deep link: `<base>/library/<libraryId>/series/<seriesId>`.
 * Upstream route source: `Kareadita/Kavita` (`UI/Web/src/app/`, Angular router
 * `library/:libraryId/series/:seriesId`). Because Kavita's series route requires both
 * `libraryId` and `seriesId`, callers pass `<libraryId>/<seriesId>` or `<libraryId>:<seriesId>`.
 * Bare `<seriesId>` without a library id returns null.
 */
export const kavitaTitleLinkAdapter: TitleLinkAdapter = {
  id: 'kavita',
  serviceSlugs: ['kavita'],
  kinds: ['comic', 'series'],
  featureIds: [FEATURE_IDS.comics],
  build(_kind, externalId, base) {
    const parts = externalId.includes('/') ? externalId.split('/') : externalId.split(':');
    if (parts.length !== 2) {
      return null;
    }
    const [libraryId, seriesId] = parts;
    if (!libraryId || !seriesId || !isNonNegativeIntId(libraryId) || !isNonNegativeIntId(seriesId)) {
      return null;
    }
    return joinBaseUrl(base, `library/${libraryId}/series/${seriesId}`);
  },
  label: openInLabel,
};
