const BASE64URL_BODY_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * Encodes an arbitrary UTF-8 author or series name into an alphanumeric-prefixed
 * base64url entity id matching `/^[A-Za-z0-9][A-Za-z0-9_.-]*$/`.
 */
export function encodeNameEntity(name: string): string {
  const bytes = new TextEncoder().encode(name);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  const base64url = btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `n${base64url}`;
}

/**
 * Decodes an entity id produced by `encodeNameEntity`, returning `null` when
 * the id is malformed, non-canonical, or not valid UTF-8.
 */
export function decodeNameEntity(id: string): string | null {
  if (typeof id !== 'string' || !id.startsWith('n')) {
    return null;
  }
  const body = id.slice(1);
  if (body.length === 0 || body.length % 4 === 1 || !BASE64URL_BODY_PATTERN.test(body)) {
    return null;
  }
  const padLen = (4 - (body.length % 4)) % 4;
  const padded = body.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);

  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }

  return encodeNameEntity(decoded) === id ? decoded : null;
}
