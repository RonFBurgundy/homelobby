import { createHash, createHmac, randomBytes } from 'node:crypto';

export const MIN_TRACKSEERR_SECRET_LENGTH = 32;

export interface SignTrackseerrAssertionInput {
  readonly secret: string;
  readonly method: string;
  readonly target: string;
  readonly userId: string;
  readonly userName?: string;
  readonly body?: string | Buffer;
  readonly timestamp?: number | string;
  readonly nonce?: string;
  readonly sessionIssuedAt?: number | string;
}

/**
 * Percent-encodes a username matching Python's `urllib.parse.quote(s, safe="")`.
 */
function encodeWireName(userName: string | undefined): string {
  return encodeURIComponent(userName || '').replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Signs a TrackSeerr Gateway Assertion using HMAC-SHA256 over the canonical
 * newline-delimited request tuple.
 */
export function signTrackseerrAssertion(
  input: SignTrackseerrAssertionInput,
): Record<string, string> {
  if (input.secret.length < MIN_TRACKSEERR_SECRET_LENGTH) {
    throw new Error(
      `TrackSeerr internal secret must be at least ${MIN_TRACKSEERR_SECRET_LENGTH} characters`,
    );
  }
  if (!input.userId || /[\r\n]/.test(input.userId)) {
    throw new Error('Invalid TrackSeerr gateway userId');
  }
  if (!input.target || /[\r\n]/.test(input.target)) {
    throw new Error('Invalid TrackSeerr gateway target');
  }

  const ts =
    input.timestamp !== undefined
      ? String(input.timestamp)
      : String(Math.floor(Date.now() / 1000));
  const nonceVal = input.nonce ?? randomBytes(16).toString('hex');
  const issued =
    input.sessionIssuedAt !== undefined ? String(input.sessionIssuedAt) : ts;
  const wireName = encodeWireName(input.userName);
  const bodySha256 = createHash('sha256')
    .update(input.body ?? '')
    .digest('hex');

  const canonical = [
    input.method.toUpperCase(),
    input.target,
    input.userId,
    wireName,
    ts,
    nonceVal,
    bodySha256,
    issued,
  ].join('\n');

  const signature = createHmac('sha256', input.secret)
    .update(canonical)
    .digest('hex');

  return {
    'X-TS-User-Id': input.userId,
    'X-TS-User-Name': wireName,
    'X-TS-Timestamp': ts,
    'X-TS-Nonce': nonceVal,
    'X-TS-Signature': signature,
    'X-TS-Session-Issued-At': issued,
  };
}
