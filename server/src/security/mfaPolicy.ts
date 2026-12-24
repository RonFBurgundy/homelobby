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

export interface AuthenticatorRecommendationInput {
  readonly user: { readonly id: number; readonly role: string; readonly authProvider: string };
  readonly adapter: {
    readonly providesSecondFactor?: boolean;
    readonly accountSecondFactor?: boolean;
  } | undefined;
}

/**
 * Whether to suggest an authenticator app to this user: only where their sign-in has no second step of its
 * own. Enrolled users and admins held to the admin policy always count; opting in stays possible for all.
 */
export function authenticatorRecommended(
  db: Database.Database,
  { user, adapter }: AuthenticatorRecommendationInput,
): boolean {
  const policy = readMfaPolicy(db);
  if (userHasTotp(db, user.id)) {
    return true;
  }
  if (user.role === 'admin' && policy.requireAdminMfa) {
    return true;
  }
  if (adapter?.providesSecondFactor === true) {
    return !policy.trustProviderMfa;
  }
  return adapter?.accountSecondFactor !== true;
}
