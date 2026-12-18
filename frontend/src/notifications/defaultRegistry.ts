import { createHomelobbyAdapter } from './adapters/homelobby';
import { createTrackseerrAdapter } from './adapters/trackseerr';
import { createInboxRegistry } from './registry';
import type { InboxRegistry } from './types';

/** The single place inbox adapters are registered; add new integrations here. */
export function createDefaultInboxRegistry(getCsrfToken: () => string | null): InboxRegistry {
  return createInboxRegistry([
    createHomelobbyAdapter(getCsrfToken),
    createTrackseerrAdapter(getCsrfToken),
  ]);
}
