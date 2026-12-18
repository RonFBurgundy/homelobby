import type Database from 'better-sqlite3';
import type { QuotaCountContext } from './types.js';

export interface LocalLedgerEntry {
  readonly userId: number;
  readonly integration: string;
  readonly kind: string;
  readonly createdAt?: string;
}

/** Records one request in the generic ledger (for integrations with no table of their own). */
export function recordLocalRequest(db: Database.Database, entry: LocalLedgerEntry): void {
  db.prepare(
    'INSERT INTO local_request_ledger (user_id, integration, kind, created_at) VALUES (?, ?, ?, ?)',
  ).run(entry.userId, entry.integration, entry.kind, entry.createdAt ?? new Date().toISOString());
}

/** Default `countUsed` implementation backed by `local_request_ledger`. */
export function ledgerCounter(
  integration: string,
  kind: string,
): (ctx: QuotaCountContext) => number {
  return ({ db, userId, sinceIso }) => {
    const row = db
      .prepare<[number, string, string, string], { n: number }>(
        `SELECT COUNT(*) AS n FROM local_request_ledger
         WHERE user_id = ? AND integration = ? AND kind = ? AND created_at >= ?`,
      )
      .get(userId, integration, kind, sinceIso);
    return row?.n ?? 0;
  };
}
