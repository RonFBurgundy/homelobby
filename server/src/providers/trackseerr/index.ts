import { createTrackseerrAccount } from './account.js';
import { createTrackseerrConcerts } from './concerts.js';
import { createTrackseerrDiscover } from './discover.js';
import { createTrackseerrIssues } from './issues.js';
import { createTrackseerrLayout } from './layout.js';
import { createTrackseerrMedia } from './media.js';
import { createTrackseerrMixes } from './mixes.js';
import { createTrackseerrNotifications } from './notifications.js';
import { createTrackseerrPlaylists } from './playlists.js';
import { createTrackseerrRequests } from './requests.js';
import { createTrackseerrSearch } from './search.js';
import { createTrackseerrTaste } from './taste.js';
import {
  createTrackseerrTransport,
  type CreateTrackseerrClientOptions,
  type TrackseerrClient,
} from './transport.js';

export {
  TRACKSEERR_UNKNOWN_USER_DETAIL,
  TRACKSEERR_UNLINKED_MESSAGE,
  TrackseerrAccountMissingError,
  TrackseerrAuthRequiredError,
  TrackseerrForbiddenError,
  TrackseerrHttpError,
  TrackseerrProvisioningUnavailableError,
  TrackseerrUnlinkedError,
} from './errors.js';
export { normalizeTrackseerrCoverUrl } from './normalize/common.js';
export { normalizeGenres } from './normalize/discovery.js';
export { artistImageCredit, normalizeArtistProfile } from './normalize/profile.js';
export type {
  CreateTrackseerrClientOptions,
  TrackseerrClient,
  TrackseerrContext,
  TrackseerrDiscoverParams,
} from './transport.js';

export function createTrackseerrClient(
  options: CreateTrackseerrClientOptions,
): TrackseerrClient {
  const ctx = createTrackseerrTransport(options);
  const discover = createTrackseerrDiscover(ctx);
  const requests = createTrackseerrRequests(ctx);
  const media = createTrackseerrMedia(ctx);
  const playlists = createTrackseerrPlaylists(ctx);
  const mixes = createTrackseerrMixes(ctx);
  const account = createTrackseerrAccount(ctx, {
    listRequests: requests.listRequests,
    listPlaylists: playlists.listPlaylists,
  });
  const search = createTrackseerrSearch(ctx);
  const layout = createTrackseerrLayout(ctx);
  const taste = createTrackseerrTaste(ctx);
  const concerts = createTrackseerrConcerts(ctx);
  const issues = createTrackseerrIssues(ctx);
  const notifications = createTrackseerrNotifications(ctx);

  return {
    isConfigured: ctx.isConfigured,
    ensureAccount: account.ensureAccount,
    discover: discover.discover,
    createRequest: requests.createRequest,
    createBatchRequest: requests.createBatchRequest,
    discoverForMe: discover.discoverForMe,
    getForMeRowPage: discover.getForMeRowPage,
    getDetail: media.getDetail,
    getArtistProfile: media.getArtistProfile,
    listRequests: requests.listRequests,
    deleteRequest: requests.deleteRequest,
    listPlaylists: playlists.listPlaylists,
    listMixes: mixes.listMixes,
    createMix: mixes.createMix,
    updateMix: mixes.updateMix,
    deleteMix: mixes.deleteMix,
    previewMix: mixes.previewMix,
    generateMix: mixes.generateMix,
    getMixResult: mixes.getMixResult,
    getPlaylistTracks: playlists.getPlaylistTracks,
    listPlexPlaylists: playlists.listPlexPlaylists,
    getPlexPlaylistItems: playlists.getPlexPlaylistItems,
    getAccountSummary: account.getAccountSummary,
    fetchCover: media.fetchCover,
    searchUnified: search.searchUnified,
    getLayout: layout.getLayout,
    updateLayout: layout.updateLayout,
    refreshForMe: discover.refreshForMe,
    createPlaylist: playlists.createPlaylist,
    setPlaylistEnabled: playlists.setPlaylistEnabled,
    deletePlaylist: playlists.deletePlaylist,
    getScrobbleConfig: account.getScrobbleConfig,
    listListens: account.listListens,
    updateScrobbleConfig: account.updateScrobbleConfig,
    getAccount: account.getAccount,
    getFavoriteArtists: account.getFavoriteArtists,
    putFavoriteArtists: account.putFavoriteArtists,
    skipOnboarding: account.skipOnboarding,
    getArtistSuggestions: account.getArtistSuggestions,
    getFavoriteRatings: account.getFavoriteRatings,
    getConcertLocation: concerts.getConcertLocation,
    updateConcertLocation: concerts.updateConcertLocation,
    deleteConcertLocation: concerts.deleteConcertLocation,
    searchConcertLocations: concerts.searchConcertLocations,
    getNotificationInbox: notifications.getNotificationInbox,
    getNotificationUnreadCount: notifications.getNotificationUnreadCount,
    markNotificationRead: notifications.markNotificationRead,
    markAllNotificationsRead: notifications.markAllNotificationsRead,
    deleteNotification: notifications.deleteNotification,
    getNotificationPrefs: notifications.getNotificationPrefs,
    updateNotificationPrefs: notifications.updateNotificationPrefs,
    listNotificationChannels: notifications.listNotificationChannels,
    createNotificationChannel: notifications.createNotificationChannel,
    deleteNotificationChannel: notifications.deleteNotificationChannel,
    testNotificationChannel: notifications.testNotificationChannel,
    getConcertsNearMe: concerts.getConcertsNearMe,
    getSavedConcerts: concerts.getSavedConcerts,
    listArtistConcerts: concerts.listArtistConcerts,
    fetchShowCalendar: concerts.fetchShowCalendar,
    getStoreLinks: concerts.getStoreLinks,
    getTasteMap: taste.getTasteMap,
    getTasteMapTimeline: taste.getTasteMapTimeline,
    getTasteSettings: taste.getTasteSettings,
    putTasteGenres: taste.putTasteGenres,
    postTasteFeedback: taste.postTasteFeedback,
    deleteTasteFeedback: taste.deleteTasteFeedback,
    postGemEvent: taste.postGemEvent,
    postDiscoverEvent: taste.postDiscoverEvent,
    isTasteAvailableFor: taste.isTasteAvailableFor,
    startHistoryImport: taste.startHistoryImport,
    sendHistoryImportBatch: taste.sendHistoryImportBatch,
    finishHistoryImport: taste.finishHistoryImport,
    abortHistoryImport: taste.abortHistoryImport,
    getHistoryImportStatus: taste.getHistoryImportStatus,
    saveConcert: concerts.saveConcert,
    unsaveConcert: concerts.unsaveConcert,
    listIssues: issues.listIssues,
    createIssue: issues.createIssue,
    getIssueThread: issues.getIssueThread,
    addIssueComment: issues.addIssueComment,
    setIssueStatus: issues.setIssueStatus,
  };
}
