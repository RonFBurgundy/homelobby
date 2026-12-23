import { listOpenFulfilmentRequests } from '../../db/bookRequests.js';
import type Database from 'better-sqlite3';
import type { BookReconciler } from '../bookReconcile.js';
import type { AvailabilityWatcher } from '../notifications/types.js';
import type { BookFulfilmentRegistry } from './types.js';

export const BOOK_FULFILMENT_WATCHER_ID = 'book-fulfilment';
export const BOOK_FULFILMENT_WATCHER_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Asks every configured backend (one upstream call each, and only when it holds an open request)
 * which of its requests are fulfilled, then marks those Home Lobby requests available through the
 * reconciler so the requester gets the normal "available" notification.
 */
export function createBookFulfilmentWatcher(deps: {
  readonly db: Database.Database;
  readonly backends: BookFulfilmentRegistry;
  readonly reconciler: BookReconciler;
}): AvailabilityWatcher {
  return {
    id: BOOK_FULFILMENT_WATCHER_ID,
    intervalMs: BOOK_FULFILMENT_WATCHER_INTERVAL_MS,
    async run(ctx): Promise<void> {
      for (const backend of deps.backends.list()) {
        if (!backend.listFulfilled || !backend.isConfigured()) continue;
        const open = listOpenFulfilmentRequests(deps.db, backend.id);
        if (open.length === 0) continue;
        let fulfilled: ReadonlySet<string>;
        try {
          fulfilled = await backend.listFulfilled({ log: ctx.logger });
        } catch (err) {
          ctx.logger.warn(
            { watcher: BOOK_FULFILMENT_WATCHER_ID, backend: backend.id, err: err instanceof Error ? err.message : 'unknown error' },
            'Book fulfilment backend could not list fulfilled requests',
          );
          continue;
        }
        let flipped = 0;
        for (const request of open) {
          if (fulfilled.has(request.ref) && (await deps.reconciler.confirmAvailable(request.id))) {
            flipped += 1;
          }
        }
        ctx.logger.info(
          { watcher: BOOK_FULFILMENT_WATCHER_ID, backend: backend.id, open: open.length, available: flipped },
          'Book fulfilment sweep finished',
        );
      }
      await deps.reconciler.idle();
    },
  };
}
