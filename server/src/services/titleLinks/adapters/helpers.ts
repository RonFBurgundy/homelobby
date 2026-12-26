/** Safe single-segment external id: printable ASCII without slashes, whitespace, or control chars. */
const SAFE_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,128}$/;

/** Positive integer id (TMDB, Calibre-Web book id, Kavita ids). */
const POSITIVE_INT_RE = /^[1-9]\d{0,11}$/;

/** Non-negative integer id (Kavita library/series ids). */
const NON_NEGATIVE_INT_RE = /^\d{1,12}$/;

export function isSafeSegmentId(value: string): boolean {
  return SAFE_SEGMENT_RE.test(value);
}

export function isPositiveIntId(value: string): boolean {
  return POSITIVE_INT_RE.test(value);
}

export function isNonNegativeIntId(value: string): boolean {
  return NON_NEGATIVE_INT_RE.test(value);
}

/**
 * Joins `relativePath` (which may include `?query` and/or `#hash`) onto `base` while preserving
 * any reverse-proxy subpath on `base.pathname` and discarding any query/hash on `base`.
 */
export function joinBaseUrl(base: URL, relativePath: string): URL {
  const basePath = base.pathname.replace(/\/+$/, '');
  const cleanRel = relativePath.replace(/^\/+/, '');

  const hashIdx = cleanRel.indexOf('#');
  const beforeHash = hashIdx === -1 ? cleanRel : cleanRel.slice(0, hashIdx);
  const hash = hashIdx === -1 ? '' : cleanRel.slice(hashIdx);

  const queryIdx = beforeHash.indexOf('?');
  const pathPart = queryIdx === -1 ? beforeHash : beforeHash.slice(0, queryIdx);
  const query = queryIdx === -1 ? '' : beforeHash.slice(queryIdx);

  const next = new URL(base.origin);
  next.pathname = pathPart ? `${basePath}/${pathPart}` : basePath || '/';
  next.search = query;
  next.hash = hash;
  return next;
}

export function openInLabel(serviceName: string): string {
  const trimmed = serviceName.trim();
  return trimmed.length > 0 ? `Open in ${trimmed}` : '';
}
