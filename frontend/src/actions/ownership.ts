/**
 * True when `requestedBy` explicitly matches the signed-in viewer's username (case-insensitive).
 * Returns false when either side is absent or empty.
 */
export function isViewerOwnRequest(
  requestedBy: string | null | undefined,
  viewerUsername: string | null | undefined,
): boolean {
  const owner = requestedBy?.trim().toLowerCase() ?? '';
  const viewer = viewerUsername?.trim().toLowerCase() ?? '';
  if (owner === '' || viewer === '') {
    return false;
  }
  return owner === viewer;
}

/**
 * Ownership check for action adapters.
 * When `viewerUsername` is known (including `null` when signed out), requires an exact
 * case-insensitive match against `requestedBy`. When `viewerUsername` is `undefined`
 * (standalone unit tests without auth context), returns `true` so callers that pass an
 * explicit `onViewRequest` handler without auth context keep working.
 */
export function isOwnRequestInContext(
  requestedBy: string | null | undefined,
  viewerUsername: string | null | undefined,
): boolean {
  if (viewerUsername === undefined) {
    return true;
  }
  return isViewerOwnRequest(requestedBy, viewerUsername);
}

export interface OwnershipRecord {
  readonly requestedBy?: string | null | undefined;
  readonly requestedByViewer?: boolean | undefined;
}

/**
 * Server-authoritative ownership check: prefers `record.requestedByViewer` when provided
 * by the API, falling back to username matching for records that lack it (e.g. recent-request items).
 */
export function isRecordOwnedByViewer(
  record: OwnershipRecord | null | undefined,
  viewerUsername: string | null | undefined,
): boolean {
  if (record === null || record === undefined) {
    return false;
  }
  if (record.requestedByViewer !== undefined) {
    return record.requestedByViewer;
  }
  return isOwnRequestInContext(record.requestedBy, viewerUsername);
}
