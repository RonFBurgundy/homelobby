import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW_STEPS = 1;
const SECRET_BYTES = 20;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

/** Decode RFC 4648 base32 (case-insensitive, spaces and padding ignored). Returns null on invalid input. */
export function base32Decode(input: string): Buffer | null {
  const cleaned = input.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): Buffer {
  return randomBytes(SECRET_BYTES);
}

/** RFC 4226 HOTP (SHA-1) for an 8-byte big-endian counter. */
export function hotp(secret: Buffer, counter: number, digits: number = TOTP_DIGITS): string {
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', secret).update(counterBytes).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return (binary % 10 ** digits).toString().padStart(digits, '0');
}

export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

export function totpAt(secret: Buffer, nowMs: number, digits: number = TOTP_DIGITS): string {
  return hotp(secret, totpStep(nowMs), digits);
}

export function normalizeTotpCode(raw: string): string | null {
  const cleaned = raw.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(cleaned) ? cleaned : null;
}

export type TotpVerdict = { readonly ok: true; readonly step: number } | { readonly ok: false };

export interface VerifyTotpOptions {
  readonly nowMs?: number;
  /** Highest step already accepted for this secret; that step and earlier ones are rejected (replay). */
  readonly lastUsedStep?: number | null;
  readonly windowSteps?: number;
}

/**
 * Check a code against steps now-window..now+window. Every candidate is compared in constant time
 * and there is no early exit, so timing does not reveal which step (if any) matched. A step at or
 * before `lastUsedStep` never matches.
 */
export function verifyTotp(secret: Buffer, rawCode: string, options: VerifyTotpOptions = {}): TotpVerdict {
  const code = normalizeTotpCode(rawCode);
  if (code === null) return { ok: false };
  const currentStep = totpStep(options.nowMs ?? Date.now());
  const window = options.windowSteps ?? TOTP_WINDOW_STEPS;
  const lastUsed = options.lastUsedStep ?? null;
  const provided = Buffer.from(code, 'utf8');

  let matched: number | null = null;
  for (let step = currentStep - window; step <= currentStep + window; step += 1) {
    if (step < 0) continue;
    const expected = Buffer.from(hotp(secret, step), 'utf8');
    const equal = timingSafeEqual(expected, provided);
    const fresh = lastUsed === null || step > lastUsed;
    if (equal && fresh && matched === null) {
      matched = step;
    }
  }
  return matched === null ? { ok: false } : { ok: true, step: matched };
}

export function buildOtpauthUri(params: {
  readonly issuer: string;
  readonly account: string;
  readonly secretBase32: string;
}): string {
  const issuer = params.issuer.replace(/[:\r\n]/g, ' ').trim() || 'Home Lobby';
  const account = params.account.replace(/[:\r\n]/g, ' ').trim() || 'user';
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({
    secret: params.secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}
