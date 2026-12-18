import type Database from 'better-sqlite3';
import type { IdentityLogger, IdentityRef } from './types.js';

/** Finds the Home Lobby user for an upstream owner reference, or null when unknown/ambiguous. */
export function resolveUser(
  db: Database.Database,
  integration: string,
  ref: IdentityRef,
  logger?: IdentityLogger,
): number | null {
  const externalId = ref.externalId?.trim();
  if (externalId) {
    const row = db
      .prepare<[string, string], { user_id: number }>(
        'SELECT user_id FROM external_identities WHERE integration = ? AND external_id = ?',
      )
      .get(integration, externalId);
    if (row) {
      return row.user_id;
    }
  }
  const byField = (column: 'username' | 'email', value: string | undefined): number | null => {
    const needle = value?.trim().toLowerCase();
    if (!needle) {
      return null;
    }
    const rows = db
      .prepare<[string, string], { user_id: number }>(
        `SELECT user_id FROM external_identities
         WHERE integration = ? AND lower(${column}) = ? AND source != 'fallback' LIMIT 2`,
      )
      .all(integration, needle);
    if (rows.length > 1) {
      logger?.debug?.({ integration, field: column }, 'Ambiguous external identity match');
      return null;
    }
    return rows[0]?.user_id ?? null;
  };
  return byField('username', ref.username) ?? byField('email', ref.email);
}
