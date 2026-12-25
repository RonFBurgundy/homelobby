import { createSeerrAccount } from './account.js';
import { createSeerrDiscover } from './discover.js';
import { createSeerrIssues } from './issues.js';
import { createSeerrMedia } from './media.js';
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
export { SEERR_PROBE } from './transport.js';
export {
  SeerrHttpError,
  SeerrNetworkNotAllowedError,
  SeerrStudioNotAllowedError,
  type CreateSeerrClientOptions,
  type SeerrClient,
  type SeerrDiscoverParams,
  type SeerrLogger,
} from './types.js';

export function createSeerrClient(options: CreateSeerrClientOptions): SeerrClient {
  const ctx = createSeerrTransport(options);
  const users = createSeerrUsers(ctx);
  const media = createSeerrMedia(ctx);
  const discover = createSeerrDiscover(ctx, { fetchMediaDetail: media.fetchMediaDetail });
  const requests = createSeerrRequests(ctx, {
    resolveSeerrUserId: users.resolveSeerrUserId,
    fetchMediaDetail: media.fetchMediaDetail,
  });
  const watchlist = createSeerrWatchlist(ctx, {
    resolveSeerrUserId: users.resolveSeerrUserId,
    fetchMediaDetail: media.fetchMediaDetail,
  });
  const issues = createSeerrIssues(ctx, { resolveSeerrUserId: users.resolveSeerrUserId });
  const account = createSeerrAccount(ctx, { resolveSeerrUserId: users.resolveSeerrUserId });

  return {
    isConfigured: ctx.isConfigured,
    getDiscoverPrefs: account.getDiscoverPrefs,
    updateDiscoverPrefs: account.updateDiscoverPrefs,
    discover: discover.discover,
    discoverHome: discover.discoverHome,
    getMediaDetail: media.getMediaDetail,
    listRecommendations: media.listRecommendations,
    getPersonDetail: media.getPersonDetail,
    getCollection: media.getCollection,
    createRequest: requests.createRequest,
    listRequests: requests.listRequests,
    listRequestsForWatch: requests.listRequestsForWatch,
    deleteRequest: requests.deleteRequest,
    updateRequestSeasons: requests.updateRequestSeasons,
    listGenres: discover.listGenres,
    listNetworks: discover.listNetworks,
    discoverNetwork: discover.discoverNetwork,
    listStudios: discover.listStudios,
    discoverStudio: discover.discoverStudio,
    discoverByGenre: discover.discoverByGenre,
    listMyIssues: issues.listMyIssues,
    listWatchlist: watchlist.listWatchlist,
    ensureAccount: users.ensureAccount,
    createIssue: issues.createIssue,
    getIssueThread: issues.getIssueThread,
    addIssueComment: issues.addIssueComment,
    setIssueStatus: issues.setIssueStatus,
    getUserQuotaAndNotifications: account.getUserQuotaAndNotifications,
    updateUserNotifications: account.updateUserNotifications,
  };
}
