import type Database from 'better-sqlite3';
import { createSecretBox, SecretBoxError, type SecretBox } from '../../security/secretBox.js';
import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  generateTotpSecret,
  verifyTotp,
} from '../../security/totp.js';
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
} from '../../security/recoveryCodes.js';

/** Failures allowed per user in the window before every attempt is refused for a while. */
export const MAX_FAILURES_PER_WINDOW = 10;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;

export type TotpProof = { readonly code: string } | { readonly recoveryCode: string };

export type TotpCheckResult =
  | { readonly ok: true; readonly method: 'totp' | 'recovery' }
  | { readonly ok: false; readonly reason: 'invalid' | 'locked' | 'not_enabled' };

export type TotpConfirmResult =
  | { readonly ok: true; readonly recoveryCodes: string[] }
  | { readonly ok: false; readonly reason: 'invalid' | 'locked' | 'no_pending_setup' };

export type TotpSetupResult =
  | { readonly ok: true; readonly otpauthUri: string; readonly secretBase32: string }
  | { readonly ok: false; readonly reason: 'already_enabled' };

export interface TotpStatus {
  readonly enabled: boolean;
  readonly setupPending: boolean;
  readonly recoveryCodesRemaining: number;
}

export interface TotpService {
  status(userId: number): TotpStatus;
  isEnabled(userId: number): boolean;
  /** Create (or replace) a pending secret. Refused while an authenticator is already enabled. */
  beginSetup(userId: number, accountLabel: string): TotpSetupResult;
  /** Activate the pending secret with a first valid code; returns fresh recovery codes (shown once). */
  confirmSetup(userId: number, code: string): TotpConfirmResult;
  /** Verify a code or recovery code for an enabled authenticator; consumes the step or recovery code. */
  verify(userId: number, proof: TotpProof): TotpCheckResult;
  /** Replace all recovery codes; the caller must have verified a current proof first. */
  regenerateRecoveryCodes(userId: number): string[];
  /** Remove the authenticator and its recovery codes. Returns false when none existed. */
  remove(userId: number): boolean;
  listEnabledUserIds(): number[];
}

export interface TotpLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface CreateTotpServiceOptions {
  readonly db: Database.Database;
  readonly sessionSecret: string;
  readonly issuer: () => string;
  readonly now?: () => number;
  readonly secretBox?: SecretBox;
  readonly logger?: TotpLogger;
}

interface TotpRow {
  readonly secret_enc: string;
  readonly enabled_at: string | null;
  readonly last_used_step: number | null;
}

export function createTotpService(opts: CreateTotpServiceOptions): TotpService {
  const { db, sessionSecret } = opts;
  const now = opts.now ?? ((): number => Date.now());
  const box = opts.secretBox ?? createSecretBox(sessionSecret, 'totp-secret');
  const failures = new Map<number, { count: number; windowStartMs: number }>();

  const isLocked = (userId: number): boolean => {
    const entry = failures.get(userId);
    if (!entry) return false;
    if (now() - entry.windowStartMs >= FAILURE_WINDOW_MS) {
      failures.delete(userId);
      return false;
    }
    return entry.count >= MAX_FAILURES_PER_WINDOW;
  };

  const recordFailure = (userId: number): void => {
    const entry = failures.get(userId);
    if (!entry || now() - entry.windowStartMs >= FAILURE_WINDOW_MS) {
      failures.set(userId, { count: 1, windowStartMs: now() });
    } else {
      entry.count += 1;
    }
  };

  const getRow = (userId: number): TotpRow | undefined =>
    db
      .prepare<[number], TotpRow>(
        'SELECT secret_enc, enabled_at, last_used_step FROM user_totp WHERE user_id = ?',
      )
      .get(userId);

  const openSecret = (row: TotpRow): Buffer | null => {
    try {
      return base32Decode(box.open(row.secret_enc));
    } catch (err) {
      if (err instanceof SecretBoxError) {
        // Sealed under a different SESSION_SECRET or corrupted: treat as unusable rather than crash.
        opts.logger?.error({ reason: err.message }, '[mfa] stored authenticator secret could not be opened');
        return null;
      }
      throw err;
    }
  };

  /** Atomically claim a step: fails when a concurrent or earlier verification already used it. */
  const claimStep = (userId: number, step: number): boolean =>
    db
      .prepare<[number, string, number, number]>(
        `UPDATE user_totp SET last_used_step = ?, updated_at = ?
         WHERE user_id = ? AND (last_used_step IS NULL OR last_used_step < ?)`,
      )
      .run(step, new Date(now()).toISOString(), userId, step).changes === 1;

  const checkCode = (userId: number, row: TotpRow, code: string): boolean => {
    const secret = openSecret(row);
    if (!secret) return false;
    const verdict = verifyTotp(secret, code, { nowMs: now(), lastUsedStep: row.last_used_step });
    return verdict.ok && claimStep(userId, verdict.step);
  };

  const consumeRecoveryCode = (userId: number, raw: string): boolean => {
    const normalized = normalizeRecoveryCode(raw);
    if (normalized === null) return false;
    const hash = hashRecoveryCode(sessionSecret, normalized);
    return (
      db
        .prepare<[string, number, string]>(
          'UPDATE user_recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
        )
        .run(new Date(now()).toISOString(), userId, hash).changes === 1
    );
  };

  const storeRecoveryCodes = (userId: number): string[] => {
    const codes = generateRecoveryCodes();
    const del = db.prepare<[number]>('DELETE FROM user_recovery_codes WHERE user_id = ?');
    const ins = db.prepare<[number, string]>(
      'INSERT INTO user_recovery_codes (user_id, code_hash, used_at) VALUES (?, ?, NULL)',
    );
    db.transaction(() => {
      del.run(userId);
      for (const code of codes) {
        const normalized = normalizeRecoveryCode(code);
        if (normalized === null) throw new Error('Generated an invalid recovery code');
        ins.run(userId, hashRecoveryCode(sessionSecret, normalized));
      }
    })();
    return codes;
  };

  return {
    status(userId) {
      const row = getRow(userId);
      const remaining =
        row?.enabled_at != null
          ? (db
              .prepare<[number], { readonly n: number }>(
                'SELECT COUNT(*) AS n FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL',
              )
              .get(userId)?.n ?? 0)
          : 0;
      return {
        enabled: row?.enabled_at != null,
        setupPending: row !== undefined && row.enabled_at === null,
        recoveryCodesRemaining: remaining,
      };
    },
    isEnabled: (userId) => getRow(userId)?.enabled_at != null,
    beginSetup(userId, accountLabel) {
      const existing = getRow(userId);
      if (existing?.enabled_at != null) {
        return { ok: false, reason: 'already_enabled' };
      }
      const secretBase32 = base32Encode(generateTotpSecret());
      const stamp = new Date(now()).toISOString();
      db.prepare<[number, string, string, string]>(
        `INSERT INTO user_totp (user_id, secret_enc, enabled_at, last_used_step, created_at, updated_at)
         VALUES (?, ?, NULL, NULL, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           secret_enc = excluded.secret_enc, enabled_at = NULL, last_used_step = NULL, updated_at = excluded.updated_at`,
      ).run(userId, box.seal(secretBase32), stamp, stamp);
      return {
        ok: true,
        secretBase32,
        otpauthUri: buildOtpauthUri({ issuer: opts.issuer(), account: accountLabel, secretBase32 }),
      };
    },
    confirmSetup(userId, code) {
      const row = getRow(userId);
      if (!row || row.enabled_at !== null) {
        return { ok: false, reason: 'no_pending_setup' };
      }
      if (isLocked(userId)) return { ok: false, reason: 'locked' };
      if (!checkCode(userId, row, code)) {
        recordFailure(userId);
        return { ok: false, reason: 'invalid' };
      }
      const stamp = new Date(now()).toISOString();
      db.prepare<[string, string, number]>(
        'UPDATE user_totp SET enabled_at = ?, updated_at = ? WHERE user_id = ? AND enabled_at IS NULL',
      ).run(stamp, stamp, userId);
      failures.delete(userId);
      return { ok: true, recoveryCodes: storeRecoveryCodes(userId) };
    },
    verify(userId, proof) {
      const row = getRow(userId);
      if (!row || row.enabled_at === null) return { ok: false, reason: 'not_enabled' };
      if (isLocked(userId)) return { ok: false, reason: 'locked' };
      const ok =
        'code' in proof ? checkCode(userId, row, proof.code) : consumeRecoveryCode(userId, proof.recoveryCode);
      if (!ok) {
        recordFailure(userId);
        return { ok: false, reason: 'invalid' };
      }
      failures.delete(userId);
      return { ok: true, method: 'code' in proof ? 'totp' : 'recovery' };
    },
    regenerateRecoveryCodes: (userId) => storeRecoveryCodes(userId),
    remove(userId) {
      return db.transaction(() => {
        db.prepare<[number]>('DELETE FROM user_recovery_codes WHERE user_id = ?').run(userId);
        return db.prepare<[number]>('DELETE FROM user_totp WHERE user_id = ?').run(userId).changes > 0;
      })();
    },
    listEnabledUserIds() {
      return db
        .prepare<[], { readonly user_id: number }>(
          'SELECT user_id FROM user_totp WHERE enabled_at IS NOT NULL ORDER BY user_id',
        )
        .all()
        .map((r) => r.user_id);
    },
  };
}
