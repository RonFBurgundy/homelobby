import type Database from 'better-sqlite3';
import { z } from 'zod';
import { GENERAL_SETTINGS_KEY } from '../services/generalSettingsKey.js';
import { readSetting } from '../db/appSettings.js';

const PolicySchema = z
  .object({
    requireAdminMfa: z.boolean().optional(),
    trustProviderMfa: z.boolean().optional(),
  })
  .passthrough();

export interface MfaPolicy {
  /** Admins without an authenticator app are held at the setup screen. Default off. */
  readonly requireAdminMfa: boolean;
  /** Providers that enforce their own second factor skip HomeLobby's step. Default on. */
  readonly trustProviderMfa: boolean;
}

/** Read the policy straight from stored settings so every code path sees the admin's latest choice. */
export function readMfaPolicy(db: Database.Database): MfaPolicy {
  const stored = readSetting(db, GENERAL_SETTINGS_KEY, PolicySchema, (err) => {
    console.warn('[mfa] unreadable general settings; using default sign-in policy', { reason: err.message });
  });
  return {
    requireAdminMfa: stored?.requireAdminMfa ?? false,
    trustProviderMfa: stored?.trustProviderMfa ?? true,
  };
}

export function userHasTotp(db: Database.Database, userId: number): boolean {
  const row = db
    .prepare<[number], { readonly one: number }>(
      'SELECT 1 AS one FROM user_totp WHERE user_id = ? AND enabled_at IS NOT NULL',
    )
    .get(userId);
  return row !== undefined;
}

/** True for an admin who the policy requires to enrol but who has not yet. */
export function adminMfaSetupRequired(
  db: Database.Database,
  user: { readonly id: number; readonly role: string },
): boolean {
  return user.role === 'admin' && readMfaPolicy(db).requireAdminMfa && !userHasTotp(db, user.id);
}
