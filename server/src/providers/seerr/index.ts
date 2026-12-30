import { createSeerrAccount } from './account.js';
import { createSeerrDiscover } from './discover.js';
import { createSeerrIssues } from './issues.js';
import { createSeerrMedia } from './media.js';
import { createSeerrCapabilities } from './permissions.js';
import { createSeerrRequestOptions } from './requestOptions.js';
import { createSeerrRequests } from './requests.js';
import { createSeerrTransport } from './transport.js';
import type { CreateSeerrClientOptions, SeerrClient } from './types.js';
import { createSeerrUsers } from './users.js';
import { createSeerrWatchlist } from './watchlist.js';

export {
  DISCOVER_NETWORKS,
  DISCOVER_STUDIOS,
  isDiscoverNetworkId,
  isDiscoverStudioId,
} from './normalize/common.js';
export {
  SEERR_ADVANCED_PERMISSION_MASK,
  SEERR_BYPASS_QUOTA_MASK,
  SEERR_PERMISSION,
  SEERR_REQUEST_AS_OTHER_USER_MASK,
  hasSeerrPermission,
} from './permissions.js';
export { SEERR_ANIME_KEYWORD_ID } from './requestOptions.js';
export { SEERR_PROBE } from './transport.js';
export {
  SeerrHttpError,
  SeerrNetworkNotAllowedError,
  SeerrStudioNotAllowedError,
  type CreateSeerrClientOptions,
  type SeerrClient,
  type SeerrDiscoverParams,
  type SeerrLogger,
  type SeerrRequestOptionsInput,
} from './types.js';

export function createSeerrClient(options: CreateSeerrClientOptions): SeerrClient {
  const ctx = createSeerrTransport(options);
  const users = createSeerrUsers(ctx);
  const media = createSeerrMedia(ctx);
  const capabilities = createSeerrCapabilities(ctx, { resolveSeerrUser: users.resolveSeerrUser });
  const requestOptions = createSeerrRequestOptions(ctx, {
    getViewerPermissions: capabilities.getViewerPermissions,
    listSeerrUsers: users.listSeerrUsers,
  });
  const discover = createSeerrDiscover(ctx, { fetchMediaDetail: media.fetchMediaDetail });
  const requests = createSeerrRequests(ctx, {
    resolveSeerrUserId: users.resolveSeerrUserId,
    fetchMediaDetail: media.fetchMediaDetail,
    getMediaInfo: media.getMediaInfo,
    validateAndResolveCreateOptions: requestOptions.validateAndResolveCreateOptions,
    getViewerPermissions: capabilities.getViewerPermissions,
    listSeerrUsers: users.listSeerrUsers,
  });
  const watchlist = createSeerrWatchlist(ctx, {
    resolveSeerrUserIdStrict: users.resolveSeerrUserIdStrict,
  });
  const issues = createSeerrIssues(ctx, {
    resolveSeerrUserId: users.resolveSeerrUserId,
    getMediaSummary: media.getMediaSummary,
  });
  const account = createSeerrAccount(ctx, { resolveSeerrUserId: users.resolveSeerrUserId });

  return {
    isConfigured: ctx.isConfigured,
    getViewer4kCapabilities: capabilities.getViewer4kCapabilities,
    getRequestOptions: requestOptions.getRequestOptions,
    getDiscoverPrefs: account.getDiscoverPrefs,
    updateDiscoverPrefs: account.updateDiscoverPrefs,
    discover: discover.discover,
    discoverHome: discover.discoverHome,
    getMediaDetail: media.getMediaDetail,
    getMediaSummary: media.getMediaSummary,
    listRecommendations: media.listRecommendations,
    getPersonDetail: media.getPersonDetail,
    getPersonCredits: media.getPersonCredits,
    searchPeople: media.searchPeople,
    getCollection: media.getCollection,
    createRequest: requests.createRequest,
    listRequests: requests.listRequests,
    listRequestsForWatch: requests.listRequestsForWatch,
    listViewerRequests: requests.listViewerRequests,
    deleteRequest: requests.deleteRequest,
    updateRequestSeasons: requests.updateRequestSeasons,
    listGenres: discover.listGenres,
    listNetworks: discover.listNetworks,
    discoverNetwork: discover.discoverNetwork,
    listStudios: discover.listStudios,
    discoverStudio: discover.discoverStudio,
    discoverByGenre: discover.discoverByGenre,
    listMyIssues: issues.listMyIssues,
    listWatchlistEntries: watchlist.listWatchlistEntries,
    ensureAccount: users.ensureAccount,
    createIssue: issues.createIssue,
    getIssueThread: issues.getIssueThread,
    addIssueComment: issues.addIssueComment,
    setIssueStatus: issues.setIssueStatus,
    getUserQuotaAndNotifications: account.getUserQuotaAndNotifications,
    updateUserNotifications: account.updateUserNotifications,
  };
}
