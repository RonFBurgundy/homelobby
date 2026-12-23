import { describe, expect, it } from 'vitest';
import { createSecretBox, openSecret, sealSecret, SecretBoxError } from '../security/secretBox.js';
import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  hotp,
  totpAt,
  totpStep,
  verifyTotp,
} from '../security/totp.js';
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
} from '../security/recoveryCodes.js';
import { createMfaTicketStore } from '../services/auth/mfaTickets.js';

const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');

describe('TOTP (RFC 6238)', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the SHA-1 test vector at T=%i', (seconds, expected) => {
    expect(totpAt(RFC_SECRET, seconds * 1000, 8)).toBe(expected);
  });

  it('matches the RFC 4226 HOTP vectors', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676'];
    expected.forEach((code, counter) => expect(hotp(RFC_SECRET, counter)).toBe(code));
  });

  it('accepts the current step and one step either side, not two', () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    for (const offset of [-1, 0, 1]) {
      const code = hotp(RFC_SECRET, step + offset);
      expect(verifyTotp(RFC_SECRET, code, { nowMs: now })).toEqual({ ok: true, step: step + offset });
    }
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + 2), { nowMs: now }).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step - 2), { nowMs: now }).ok).toBe(false);
  });

  it('rejects a step that was already used (replay) but accepts a later one', () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    const code = hotp(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, { nowMs: now, lastUsedStep: step }).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, code, { nowMs: now, lastUsedStep: step + 1 }).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, code, { nowMs: now, lastUsedStep: step - 1 })).toEqual({ ok: true, step });
  });

  it('tolerates spaces and a dash but rejects malformed codes', () => {
    const now = 1_700_000_000_000;
    const code = totpAt(RFC_SECRET, now);
    expect(verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, { nowMs: now }).ok).toBe(true);
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 34 5x']) {
      expect(verifyTotp(RFC_SECRET, bad, { nowMs: now }).ok).toBe(false);
    }
  });

  it('round-trips base32 and rejects invalid characters', () => {
    const bytes = Buffer.from('Hello, authenticator!', 'utf8');
    expect(base32Decode(base32Encode(bytes))?.toString('utf8')).toBe('Hello, authenticator!');
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw 6ytb oi==')?.toString()).toBe('foobar');
    expect(base32Decode('not*base32')).toBeNull();
  });

  it('builds an otpauth URI with the issuer, account and parameters', () => {
    const uri = new URL(buildOtpauthUri({ issuer: 'Home Lobby', account: 'dana@example.com', secretBase32: 'JBSWY3DPEHPK3PXP' }));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.hostname).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/Home Lobby:dana@example.com');
    expect(uri.searchParams.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(uri.searchParams.get('issuer')).toBe('Home Lobby');
    expect(uri.searchParams.get('digits')).toBe('6');
    expect(uri.searchParams.get('period')).toBe('30');
  });
});

describe('secret box', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const box = createSecretBox('app-secret', 'totp');
    const a = box.seal('JBSWY3DPEHPK3PXP');
    const b = box.seal('JBSWY3DPEHPK3PXP');
    expect(a).not.toBe(b);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.open(a)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('detects tampering, another key, another purpose and garbage', () => {
    const box = createSecretBox('app-secret', 'totp');
    const sealed = box.seal('secret-value');
    const parts = sealed.split(':');
    const flipped = [...parts];
    flipped[3] = `${(parts[3] ?? '').slice(0, -2)}${(parts[3] ?? '').endsWith('AA') ? 'BB' : 'AA'}`;
    expect(() => box.open(flipped.join(':'))).toThrow(SecretBoxError);
    const badTag = [...parts];
    badTag[2] = Buffer.alloc(16, 1).toString('base64url');
    expect(() => box.open(badTag.join(':'))).toThrow(SecretBoxError);
    expect(() => createSecretBox('other-secret', 'totp').open(sealed)).toThrow(SecretBoxError);
    expect(() => createSecretBox('app-secret', 'other-purpose').open(sealed)).toThrow(SecretBoxError);
    expect(() => box.open('nope')).toThrow(SecretBoxError);
    expect(() => createSecretBox('', 'totp')).toThrow(SecretBoxError);
  });
});

describe('recovery codes', () => {
  it('makes 10 unique codes from the unambiguous alphabet', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const code of codes) {
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
      expect(normalizeRecoveryCode(code)).toHaveLength(10);
    }
  });

  it('normalises case and separators and rejects look-alike characters', () => {
    expect(normalizeRecoveryCode('abcde-fghjk')).toBe('ABCDEFGHJK');
    expect(normalizeRecoveryCode('ABCDE FGHJK')).toBe('ABCDEFGHJK');
    expect(normalizeRecoveryCode('ABCDE-FGHJ0')).toBeNull();
    expect(normalizeRecoveryCode('short')).toBeNull();
  });

  it('hashes with a key', () => {
    expect(hashRecoveryCode('k1', 'ABCDEFGHJK')).toBe(hashRecoveryCode('k1', 'ABCDEFGHJK'));
    expect(hashRecoveryCode('k1', 'ABCDEFGHJK')).not.toBe(hashRecoveryCode('k2', 'ABCDEFGHJK'));
  });
});

describe('MFA ticket store', () => {
  it('expires, is single use, and locks after repeated failures', () => {
    let nowMs = 0;
    const store = createMfaTicketStore({ ttlMs: 1000, maxFailures: 3, now: () => nowMs });
    const raw = store.issue(7, 'plex');
    expect(store.peek(raw)).toEqual({ status: 'ok', userId: 7, provider: 'plex' });
    expect(store.peek('forged')).toEqual({ status: 'invalid' });
    expect(store.peek(undefined)).toEqual({ status: 'invalid' });
    expect(store.consume(raw)).toBe(true);
    expect(store.consume(raw)).toBe(false);
    expect(store.peek(raw)).toEqual({ status: 'invalid' });

    const second = store.issue(7, 'plex');
    expect(store.recordFailure(second)).toBe(false);
    expect(store.recordFailure(second)).toBe(false);
    expect(store.recordFailure(second)).toBe(true);
    expect(store.peek(second)).toEqual({ status: 'invalid' });

    const third = store.issue(8, 'jellyfin');
    nowMs += 1001;
    expect(store.peek(third)).toEqual({ status: 'invalid' });
  });
});

describe('auth provider ids', () => {
  it('reserves ids that collide with fixed auth routes', async () => {
    const { createAuthProviderRegistry } = await import('../services/auth/registry.js');
    const adapter = {
      id: 'mfa',
      label: 'x',
      kind: 'credentials' as const,
      isConfigured: () => true,
      signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
    };
    expect(() => createAuthProviderRegistry().register(adapter)).toThrow(/Invalid auth provider id/);
  });
});

describe('secret box one-shot helpers', () => {
  it('round-trips and returns null for a wrong key, purpose or malformed value', () => {
    const sealed = sealSecret('hunter2', 'app-secret', 'oidc-client-secret');
    expect(openSecret(sealed, 'app-secret', 'oidc-client-secret')).toBe('hunter2');
    expect(openSecret(sealed, 'other-secret', 'oidc-client-secret')).toBeNull();
    expect(openSecret(sealed, 'app-secret', 'totp-secret')).toBeNull();
    expect(openSecret('garbage', 'app-secret', 'oidc-client-secret')).toBeNull();
  });

  it('shares one wire format with createSecretBox', () => {
    const box = createSecretBox('app-secret', 'totp-secret');
    expect(openSecret(box.seal('abc'), 'app-secret', 'totp-secret')).toBe('abc');
    expect(box.open(sealSecret('xyz', 'app-secret', 'totp-secret'))).toBe('xyz');
  });
});
