const MAX_DECODE_ROUNDS = 3;
const SAFE_PATH_ID_RE = /^[a-zA-Z0-9_.:-]{1,160}$/;
const DOTS_ONLY_RE = /^\.+$/;
const PERCENT_ESCAPE_RE = /%[0-9A-Fa-f]{2}/;

/**
 * Validates a client-influenced upstream path (optionally with a query string)
 * so it cannot escape the allowed prefixes via dot segments, including
 * percent-encoded and double-encoded forms that WHATWG URL parsing collapses.
 */
export function isSafeUpstreamPath(
  raw: string,
  allowedPrefixes: readonly string[],
  maxLength = 1000,
): boolean {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > maxLength) {
    return false;
  }
  if (!allowedPrefixes.some((prefix) => raw.startsWith(prefix))) {
    return false;
  }
  const queryIndex = raw.search(/[?#]/);
  const pathPart = queryIndex === -1 ? raw : raw.slice(0, queryIndex);
  const restPart = queryIndex === -1 ? '' : raw.slice(queryIndex);
  if (/[\\\r\n\0@]/.test(pathPart) || pathPart.includes('//')) {
    return false;
  }
  if (/[\\\r\n\0]/.test(restPart)) {
    return false;
  }
  const segments = pathPart.split('/').slice(1);
  for (const segment of segments) {
    let current = segment;
    for (let round = 0; round <= MAX_DECODE_ROUNDS; round += 1) {
      if (current.length === 0 || DOTS_ONLY_RE.test(current)) {
        return false;
      }
      if (/[\\/\0]/.test(current)) {
        return false;
      }
      const hasEncoded = round === 0 ? current.includes('%') : PERCENT_ESCAPE_RE.test(current);
      if (!hasEncoded) {
        break;
      }
      if (round === MAX_DECODE_ROUNDS) {
        // Still encoded after the maximum decode rounds: treat as hostile.
        return false;
      }
      try {
        current = decodeURIComponent(current);
      } catch {
        // Malformed percent-encoding is rejected rather than forwarded upstream.
        return false;
      }
    }
  }
  return true;
}

export function isSafePathId(raw: string): boolean {
  return SAFE_PATH_ID_RE.test(raw) && !DOTS_ONLY_RE.test(raw);
}
