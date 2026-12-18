import { createHomelobbyAdapter } from './adapters/homelobby';
import { createTrackseerrAdapter } from './adapters/trackseerr';
import { createInboxRegistry } from './registry';
import type { InboxRegistry } from './types';

let contributed: InboxRegistry | null = null;

/**
 * Adapters an integration adds at startup. The bell lists them after the built-in ones, so an
 * adapter here must not need the shell's CSRF getter (its own `fetch` wrapper owns that).
 */
export function getContributedInboxRegistry(): InboxRegistry {
  contributed ??= createInboxRegistry();
  return contributed;
}

/** The built-in inbox adapters followed by every contributed one. */
export function createDefaultInboxRegistry(getCsrfToken: () => string | null): InboxRegistry {
  return createInboxRegistry([
    createHomelobbyAdapter(getCsrfToken),
    createTrackseerrAdapter(getCsrfToken),
    ...getContributedInboxRegistry().list(),
  ]);
}
