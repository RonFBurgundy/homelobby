import { createHmac, randomInt } from 'node:crypto';

/** No 0/O/1/I/L so codes survive being read aloud or copied by hand. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_LENGTH = 10;

export function generateRecoveryCode(): string {
  let raw = '';
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i += 1) {
    raw += ALPHABET[randomInt(ALPHABET.length)];
  }
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    codes.add(generateRecoveryCode());
  }
  return [...codes];
}

/** Canonical form for hashing; null when the input cannot be a recovery code. */
export function normalizeRecoveryCode(raw: string): string | null {
  const cleaned = raw.replace(/[\s-]/g, '').toUpperCase();
  if (cleaned.length !== RECOVERY_CODE_LENGTH) return null;
  for (const char of cleaned) {
    if (!ALPHABET.includes(char)) return null;
  }
  return cleaned;
}

/** Keyed hash so a leaked database alone cannot be used to test guesses offline. */
export function hashRecoveryCode(secret: string, normalized: string): string {
  return createHmac('sha256', secret).update('recovery:').update(normalized, 'utf8').digest('hex');
}
