import type { MediaRequestProvider } from '../../../providers/index.js';
import type { MediaRequestBackend } from '../types.js';

/** Seerr stays the default: it also owns genres, networks and issues. */
export const SEERR_MEDIA_BACKEND_PRIORITY = 10;

export function createSeerrMediaBackend(seerr: MediaRequestProvider): MediaRequestBackend {
  return {
    id: 'seerr',
    label: 'Seerr',
    priority: SEERR_MEDIA_BACKEND_PRIORITY,
    capabilities: {
      editSeasons: true,
      request4k: true,
      cancelOwn: true,
    },
    viewerCapabilities: (user) =>
      seerr.getViewer4kCapabilities
        ? seerr.getViewer4kCapabilities(user)
        : Promise.resolve({ request4kMovie: false, request4kTv: false }),
    requestOptions: (user, input) =>
      seerr.getRequestOptions
        ? seerr.getRequestOptions(user, input)
        : Promise.resolve({
            servers: [],
            selected: {
              serverId: null,
              profileId: null,
              rootFolder: null,
              languageProfileId: null,
              tags: [],
            },
            profiles: [],
            rootFolders: [],
            languageProfiles: [],
            tags: [],
            isAnime: false,
            canAdvanced: false,
            can4k: false,
            canRequestAsOtherUser: false,
            canBypassQuota: false,
            users: [],
          }),
    isConfigured: () => seerr.isConfigured,
    discover: (params) => seerr.discover(params),
    discoverHome: () => seerr.discoverHome(),
    getMediaDetail: (mediaType, mediaId) => seerr.getMediaDetail(mediaType, mediaId),
    getMediaSummary: (mediaType, mediaId) =>
      seerr.getMediaSummary
        ? seerr.getMediaSummary(mediaType, mediaId)
        : seerr.getMediaDetail(mediaType, mediaId),
    createRequest: (user, input) => seerr.createRequest(user, input),
    listRequests: (user, params) =>
      seerr.listRequests(user, {
        ...params,
        allUsers: params?.allUsers === true && user.role === 'admin',
      }),
    deleteRequest: (user, requestId) => seerr.deleteRequest(user, requestId),
    updateRequestSeasons: (user, requestId, seasons) =>
      seerr.updateRequestSeasons(user, requestId, seasons),
  };
}
