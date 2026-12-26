import { FEATURE_IDS } from '@homelobby/shared';
import type { TitleLinkAdapter } from '../types.js';
import { isSafeSegmentId, joinBaseUrl, openInLabel } from './helpers.js';

/**
 * Navidrome Web UI deep links: `<base>/app/#/album/<albumId>` and `<base>/app/#/artist/<artistId>`.
 * Upstream route source: `navidrome/navidrome` (`ui/src/App.jsx`, react-admin HashRouter
 * resources `album` and `artist` mounted under `/app/`).
 */
export const navidromeTitleLinkAdapter: TitleLinkAdapter = {
  id: 'navidrome',
  serviceSlugs: ['navidrome'],
  kinds: ['album', 'artist'],
  featureIds: [FEATURE_IDS.musicLibrary],
  build(kind, externalId, base) {
    if ((kind !== 'album' && kind !== 'artist') || !isSafeSegmentId(externalId)) {
      return null;
    }
    return joinBaseUrl(base, `app/#/${kind}/${encodeURIComponent(externalId)}`);
  },
  label: openInLabel,
};
