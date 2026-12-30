export { ApiError, errorMessage, mutationHeaders } from './http';
export {
  createAdminDonationLink,
  createAdminService,
  createAdminUpgradeGoal,
  createEreaderDevice,
  createLocalMediaIssue,
  deleteAdminDonationLink,
  deleteAdminService,
  deleteAdminUpgradeGoal,
  deleteBookBookmark,
  deleteBookRequestById,
  deleteEreaderDevice,
  fetchAdminServices,
  fetchAdminUpgrades,
  fetchAudiobooks,
  completeAuth,
  fetchAuthMe,
  fetchAuthProviders,
  signInWithCredentials,
  startAuth,
  fetchBookActivity,
  fetchBookDetail,
  fetchBookDiscover,
  fetchBookRequests,
  fetchBooks,
  fetchEreaderSettings,
  fetchFeatures,
  fetchHealth,
  fetchLocalMediaIssues,
  fetchMediaDiscover,
  fetchMusicDiscover,
  fetchActivity,
  fetchActivityUsers,
  fetchSetup,
  fetchSetupOverview,
  fetchFooterStats,
  fetchMyStats,
  fetchStatHighlightsFor,
  fetchStatsFor,
  fetchWatchHistoryFor,
  type ActivityScope,
  type StatsTarget,
  fetchServices,
  fetchStatusOverview,
  fetchUpgradesOverview,
  getBookCoverUrl,
  getBookDownloadUrl,
  withBookCoverSize,
  type BookCoverSize,
  pollPlexPin,
  postAdminStatusRefresh,
  postBookRequest,
  postLogout,
  postLogoutAll,
  postMediaRequest,
  postMusicRequest,
  saveBookBookmark,
  searchRequestableBooks,
  sendBookToEreader,
  startPlexPin,
  syncAdminServicesFromEnv,
  updateAdminDonationLink,
  updateAdminService,
  updateAdminUpgradeGoal,
  updateEreaderDevice,
  updateLocalMediaIssue,
  type FetchAudiobooksParams,
  type FetchBooksParams,
  type FetchMediaRequestsParams,
  type FetchMusicRequestsParams,
} from './api';
export * from './seerrApi';
export * from './watchlistApi';
export * from './titleLinksApi';
export * from './trackseerrApi';
export * from './accountApi';
export * from './issuesApi';
export * from './mixesApi';
export * from './onboardingApi';
export * from './libraryIndexApi';
export * from './connectionsApi';
export * from './clipboard';
export * from './featuresApi';
export * from './quotaSettingsApi';
export * from './bookRoutingApi';
export * from './authProvidersApi';
export * from './featureGate';
export * from './generalSettingsApi';
export * from './mfaApi';
export * from './notificationDefaultsApi';
export * from './savedItemsApi';
export * from './libraryItemsApi';
export * from './appLinkPlatform';
export * from './bannersApi';
export { fetchPodcastDetail, fetchPodcasts, fetchRecentPodcastEpisodes } from './podcastsApi';
export type { FetchPodcastDetailParams, FetchPodcastsParams } from './podcastsApi';
export { fetchComicSeries, fetchComics, fetchRecentComics } from './comicsApi';
export type { FetchComicSeriesParams, FetchComicsParams } from './comicsApi';
export {
  fetchMusicLibraryAlbum,
  fetchMusicLibraryAlbums,
  fetchMusicLibraryArtist,
  fetchMusicLibraryArtists,
} from './musicLibraryApi';
export type { FetchMusicLibraryParams } from './musicLibraryApi';
export { fetchCollectionGaps, refreshCollectionGaps } from './collectionGapsApi';
export { fetchPerson, searchPeople } from './peopleApi';
export {
  abortHistoryImport,
  fetchHistoryImportSources,
  fetchHistoryImportStatus,
  fetchTasteMap,
  fetchTasteMapTimeline,
  fetchTasteSettings,
  fetchTasteSources,
  finishHistoryImport,
  recordDiscoverEvent,
  saveTasteGenres,
  sendHistoryImportPlays,
  sendTasteFeedback,
  startHistoryImport,
  undoTasteFeedback,
} from './musicTasteApi';
