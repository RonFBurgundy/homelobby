import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Encrypts small admin-stored secrets at rest with AES-256-GCM. The key is derived from
 * SESSION_SECRET (HKDF-SHA256) and bound to a purpose string, so a stored value only opens
 * with the same secret and purpose. Rotating SESSION_SECRET makes stored values unreadable:
 * `openSecret` returns null and the admin must save the secret again.
 */
const VERSION = 'v1';
const SALT = Buffer.from('homelobby-secret-box', 'utf8');

function deriveKey(sessionSecret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', sessionSecret, SALT, purpose, 32));
}

export function sealSecret(plain: string, sessionSecret: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(sessionSecret, purpose), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), body.toString('base64')].join(':');
}

/** Returns the plaintext, or null when the value is malformed or the key no longer matches. */
export function openSecret(sealed: string, sessionSecret: string, purpose: string): string | null {
  const parts = sealed.split(':');
  const [version, ivB64, tagB64, bodyB64] = parts;
  if (parts.length !== 4 || version !== VERSION || !ivB64 || !tagB64 || !bodyB64) {
    return null;
  }
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveKey(sessionSecret, purpose),
      Buffer.from(ivB64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(bodyB64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Wrong key (SESSION_SECRET rotated) or tampered ciphertext: treated as "no secret stored".
    return null;
  }
}
