import type { RecentRequestItem, RequestListScope } from '@homelobby/shared';

/**
 * Generic deep link into the Requests tab: which request domain to show, which section of it,
 * and optionally one item or request row inside that section. Integrations describe their own
 * targets with plain strings; the Requests view and each domain panel consume what they recognise.
 */
export interface RequestsFocus {
  /** Request domain tab, e.g. `media`, `music`, `books`. */
  readonly domain: string;
  /** Section inside the domain, e.g. `playlists`. */
  readonly section?: string;
  /** Item to open inside the section, e.g. a playlist id or My Requests row key. */
  readonly itemId?: string;
  /** Specific recent-request id (e.g. `seerr:42`, `book:7`, `music:r1`) to scroll to and highlight in My Requests. */
  readonly requestId?: string;
  /** Target request list scope (e.g. `'all'` for admins). */
  readonly scope?: RequestListScope;
}

/**
 * Maps a `RecentRequestItem` to the corresponding My Requests row key (`media-<id>`,
 * `books-<id>`, `music-<id>`, or `group-<groupId>`).
 */
export function rowKeyForRecentRequest(item: RecentRequestItem): string {
  if (item.group !== null) {
    return `group-${item.group.id}`;
  }
  if (item.domain === 'books' && item.book !== null) {
    return `books-${item.book.requestId}`;
  }
  const colonIdx = item.id.indexOf(':');
  const rawId = colonIdx >= 0 ? item.id.slice(colonIdx + 1) : item.id;
  if (item.domain === 'media') {
    return `media-${rawId}`;
  }
  if (item.domain === 'books') {
    return `books-${rawId}`;
  }
  if (item.domain === 'music') {
    return `music-${rawId}`;
  }
  return `${item.domain}-${rawId}`;
}

/** Builds a `RequestsFocus` that opens My Requests on the item's domain tab and highlights its row. */
export function requestsFocusForRecentRequest(
  item: RecentRequestItem,
  scope?: RequestListScope,
): RequestsFocus {
  return {
    domain: item.domain,
    itemId: rowKeyForRecentRequest(item),
    requestId: item.id,
    ...(scope ? { scope } : {}),
  };
}

let pending: RequestsFocus | null = null;

/** Records where the Requests tab should land next time it becomes active. */
export function setRequestsFocus(focus: RequestsFocus): void {
  pending = focus;
}

/** Reads the pending focus without clearing it. */
export function peekRequestsFocus(): RequestsFocus | null {
  return pending;
}

/** Takes the pending focus when it targets `domain`; leaves other domains' focus in place. */
export function consumeRequestsFocus(domain: string): RequestsFocus | null {
  if (pending === null || pending.domain !== domain) {
    return null;
  }
  const taken = pending;
  pending = null;
  return taken;
}

/**
 * Takes a pending My Requests row focus (one carrying `requestId` and no sub-panel `section`),
 * leaving domain-panel section focuses (such as `section: 'playlists'`) intact.
 */
export function consumeMyRequestsFocus(): RequestsFocus | null {
  if (pending === null || pending.requestId === undefined || pending.section !== undefined) {
    return null;
  }
  const taken = pending;
  pending = null;
  return taken;
}
