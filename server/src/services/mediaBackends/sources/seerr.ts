import type { MediaRequestProvider } from '../../../providers/index.js';
import type { MediaRequestBackend } from '../types.js';

/** Seerr stays the default: it also owns genres, networks, issues and watchlists. */
export const SEERR_MEDIA_BACKEND_PRIORITY = 10;

export function createSeerrMediaBackend(seerr: MediaRequestProvider): MediaRequestBackend {
  return {
    id: 'seerr',
    label: 'Seerr',
    priority: SEERR_MEDIA_BACKEND_PRIORITY,
    isConfigured: () => seerr.isConfigured,
    discover: (params) => seerr.discover(params),
    discoverHome: () => seerr.discoverHome(),
    getMediaDetail: (mediaType, mediaId) => seerr.getMediaDetail(mediaType, mediaId),
    createRequest: (user, input) => seerr.createRequest(user, input),
    listRequests: (user, params) => seerr.listRequests(user, params),
    deleteRequest: (user, requestId) => seerr.deleteRequest(user, requestId),
  };
}
