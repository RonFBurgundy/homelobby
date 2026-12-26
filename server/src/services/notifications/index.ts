export * from './types.js';
export {
  createNotificationSourceRegistry,
  isNotificationSourceSlug,
  resolveEmailPreference,
} from './sources.js';
export {
  createNotificationDefaults,
  UnknownNotificationSourceError,
  NOTIFICATION_EMAIL_DEFAULTS_KEY,
  type NotificationDefaults,
  type CreateNotificationDefaultsOptions,
} from './defaults.js';
export {
  createEmailChannel,
  createNotificationChannelRegistry,
  suppressDelivery,
  type EmailChannelOptions,
} from './channels.js';
export {
  createAppriseClient,
  parseAppriseTags,
  isAppriseConfigKey,
  AppriseError,
  APPRISE_TIMEOUT_MS,
  type AppriseClient,
  type AppriseMessage,
  type CreateAppriseClientOptions,
} from './appriseClient.js';
export {
  createAppriseChannel,
  allowedAppriseTags,
  type AppriseChannelOptions,
  type AppriseTagPolicy,
} from './appriseChannel.js';
export { createWebhookChannel, type WebhookChannelOptions } from './webhookChannel.js';
export {
  createWebhookService,
  maskWebhookTarget,
  WebhookRequestError,
  WEBHOOK_DISABLE_AFTER_FAILURES,
  type WebhookService,
  type WebhookServiceOptions,
} from './webhookService.js';
export { formatWebhookRequest, type WebhookPayload } from './webhookFormat.js';
export { createNotificationService, type CreateNotificationServiceOptions } from './service.js';
export {
  createWatcherRegistry,
  createWatcherScheduler,
  type WatcherScheduler,
  type CreateWatcherSchedulerOptions,
} from './watchers.js';
export {
  insertNotification,
  listNotifications,
  countUnreadNotifications,
  markNotificationRead,
  deleteNotification,
  markAllNotificationsRead,
  pruneNotifications,
} from './store.js';
export {
  bookNotificationSource,
  notifyBookAvailable,
  createBooksAvailabilityWatcher,
  createBookNotificationListener,
  BOOKS_NOTIFICATION_LISTENER_ID,
  BOOKS_NOTIFICATION_SOURCE,
  BOOKS_WATCHER_ID,
} from './books.js';

export { seerrNotificationSource } from './seerr.js';
