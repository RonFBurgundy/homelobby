import { createDefaultDetailRegistry } from './providers';
import type { DetailRegistry } from './registry';
import type { DetailRef } from './types';

/** Hash route that opens a title window: `#/title/<provider>/<kind>/<encoded id>`. */
export const TITLE_LINK_PREFIX = '#/title/';

const SEGMENT_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

/** The window URL for `ref`, valid for any signed-in household member who opens it. */
export function formatTitleLink(ref: DetailRef, base: { readonly origin: string; readonly pathname: string; readonly search: string }): string {
  return `${base.origin}${base.pathname}${base.search}${TITLE_LINK_PREFIX}${ref.provider}/${ref.kind}/${encodeURIComponent(ref.id)}`;
}

/** Parses a `#/title/...` hash into a seedless ref; null for anything else or malformed segments. */
export function parseTitleLink(hash: string): DetailRef | null {
  if (!hash.toLowerCase().startsWith(TITLE_LINK_PREFIX)) {
    return null;
  }
  const parts = hash.slice(TITLE_LINK_PREFIX.length).split('/');
  if (parts.length !== 3) {
    return null;
  }
  const provider = (parts[0] ?? '').toLowerCase();
  const kind = (parts[1] ?? '').toLowerCase();
  let id = '';
  try {
    id = decodeURIComponent(parts[2] ?? '');
  } catch {
    return null;
  }
  if (!SEGMENT_PATTERN.test(provider) || !SEGMENT_PATTERN.test(kind) || id === '' || id.length > 200) {
    return null;
  }
  return { provider, kind, id };
}

let linkRegistry: DetailRegistry | null = null;

/**
 * True when the registered detail providers can open `ref` without a preloaded seed, i.e. when a
 * pasted link would actually reopen this title. Windows that need a seeded item are not linkable.
 */
export function canDeepLink(ref: DetailRef): boolean {
  if (linkRegistry === null) {
    linkRegistry = createDefaultDetailRegistry();
  }
  return linkRegistry.resolve({ provider: ref.provider, kind: ref.kind, id: ref.id }) !== undefined;
}

// Read at import time: the app's own route bootstrap rewrites unknown hashes to the home route.
let initialTitleLink: DetailRef | null =
  typeof window !== 'undefined' ? parseTitleLink(window.location.hash) : null;

/** Returns the title link the page was opened with, once. */
export function takeInitialTitleLink(): DetailRef | null {
  const ref = initialTitleLink;
  initialTitleLink = null;
  return ref;
}
