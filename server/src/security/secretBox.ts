import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretBoxError';
  }
}

export interface SecretBox {
  /** Encrypt a string; the result is safe to store as text. */
  seal(plaintext: string): string;
  /** Decrypt a sealed value. Throws SecretBoxError when it was tampered with or sealed under another key. */
  open(sealed: string): string;
}

/**
 * AES-256-GCM with a key derived (HKDF-SHA256) from the app secret and a purpose label, so a
 * value sealed for one purpose cannot be opened as another.
 */
export function createSecretBox(appSecret: string, purpose: string): SecretBox {
  if (appSecret.length === 0) {
    throw new SecretBoxError('A non-empty secret is required');
  }
  const key = Buffer.from(
    hkdfSync('sha256', Buffer.from(appSecret, 'utf8'), 'homelobby-secretbox-v1', purpose, 32),
  );

  return {
    seal(plaintext) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join(
        ':',
      );
    },
    open(sealed) {
      const parts = sealed.split(':');
      if (parts.length !== 4 || parts[0] !== VERSION) {
        throw new SecretBoxError('Unrecognised sealed value');
      }
      const iv = Buffer.from(parts[1] ?? '', 'base64url');
      const tag = Buffer.from(parts[2] ?? '', 'base64url');
      const ciphertext = Buffer.from(parts[3] ?? '', 'base64url');
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
        throw new SecretBoxError('Unrecognised sealed value');
      }
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      } catch {
        throw new SecretBoxError('Sealed value failed authentication');
      }
    },
  };
}

/** One-shot helpers over the same AES-256-GCM box, for callers that treat an unreadable value as "not stored". */
export function sealSecret(plain: string, appSecret: string, purpose: string): string {
  return createSecretBox(appSecret, purpose).seal(plain);
}

/** Returns the plaintext, or null when the value is malformed or the key no longer matches (e.g. SESSION_SECRET rotated). */
export function openSecret(sealed: string, appSecret: string, purpose: string): string | null {
  try {
    return createSecretBox(appSecret, purpose).open(sealed);
  } catch (err) {
    if (err instanceof SecretBoxError) {
      return null;
    }
    throw err;
  }
}
