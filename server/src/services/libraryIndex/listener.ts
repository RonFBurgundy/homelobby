import type { AvailabilityListener } from '../availability/types.js';
import type { LibraryIndexService } from './service.js';

export const LIBRARY_INDEX_LISTENER_ID = 'library-index-refresh';

export interface LibraryIndexListenerLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/**
 * A request just became available, so that format's library changed: refresh its index now. The
 * notification is already delivered, so a refresh failure is logged and must not mark delivery failed.
 */
export function createLibraryIndexRefreshListener(deps: {
  readonly libraryIndex: LibraryIndexService;
  readonly logger: LibraryIndexListenerLogger;
}): AvailabilityListener {
  return {
    id: LIBRARY_INDEX_LISTENER_ID,
    async onAvailable(record): Promise<void> {
      try {
        await deps.libraryIndex.refresh({ format: record.kind });
      } catch (err) {
        deps.logger.warn(
          { requestId: record.id, err: err instanceof Error ? err.message : 'Unknown error' },
          'Library index refresh after book availability failed',
        );
      }
    },
  };
}
