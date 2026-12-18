import { FEATURE_IDS, type BookRequestRecord } from '@homelobby/shared';
import type { AvailabilityListener } from '../availability/types.js';
import type { BookReconciler } from '../bookReconcile.js';
import type { AvailabilityWatcher, NotificationSourceDefinition, NotifyFn } from './types.js';

export const BOOKS_NOTIFICATION_SOURCE = 'books';
export const BOOKS_WATCHER_ID = 'books-availability';
export const BOOKS_WATCHER_INTERVAL_MS = 15 * 60 * 1000;

export const bookNotificationSource: NotificationSourceDefinition = {
  source: BOOKS_NOTIFICATION_SOURCE,
  label: 'Books & Audiobooks',
  emailByDefault: false,
  featureIds: [FEATURE_IDS.books, FEATURE_IDS.audiobooks],
};

/** Notifies the requester once when their ebook/audiobook request became available. */
export async function notifyBookAvailable(
  notify: NotifyFn,
  record: BookRequestRecord,
): Promise<boolean> {
  return notify(record.userId, {
    source: BOOKS_NOTIFICATION_SOURCE,
    kind: 'request_available',
    title: `${record.title} is available`,
    body: 'Your ebook/audiobook request is ready in the library.',
    link: '#/books',
    dedupeKey: `book-request:${record.id}:available`,
  });
}

/** Sweeps every open book request so availability is noticed without anyone opening the app. */
export function createBooksAvailabilityWatcher(deps: {
  readonly reconciler: BookReconciler;
}): AvailabilityWatcher {
  return {
    id: BOOKS_WATCHER_ID,
    intervalMs: BOOKS_WATCHER_INTERVAL_MS,
    async run(ctx): Promise<void> {
      const result = await deps.reconciler.reconcileAllOpen();
      await deps.reconciler.idle();
      ctx.logger.info({ watcher: BOOKS_WATCHER_ID, ...result }, 'Book availability sweep finished');
    },
  };
}

export const BOOKS_NOTIFICATION_LISTENER_ID = 'book-notification';

/** Tells the requester their ebook/audiobook request is available. Failures propagate so delivery is retried. */
export function createBookNotificationListener(deps: { readonly notify: NotifyFn }): AvailabilityListener {
  return {
    id: BOOKS_NOTIFICATION_LISTENER_ID,
    async onAvailable(record): Promise<void> {
      await notifyBookAvailable(deps.notify, record);
    },
  };
}
