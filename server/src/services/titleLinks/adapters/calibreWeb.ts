import { FEATURE_IDS } from '@homelobby/shared';
import type { TitleLinkAdapter } from '../types.js';
import { isPositiveIntId, joinBaseUrl, openInLabel } from './helpers.js';

/**
 * Calibre-Web deep link: `<base>/book/<bookId>`.
 * Upstream route source: `janeczku/calibre-web` (`cps/web.py`, `@web.route("/book/<int:book_id>")`).
 */
export const calibreWebTitleLinkAdapter: TitleLinkAdapter = {
  id: 'calibre-web',
  serviceSlugs: ['calibre-web'],
  kinds: ['book', 'ebook'],
  featureIds: [FEATURE_IDS.books],
  build(_kind, externalId, base) {
    if (!isPositiveIntId(externalId)) {
      return null;
    }
    return joinBaseUrl(base, `book/${externalId}`);
  },
  label: openInLabel,
};
