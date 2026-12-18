import type Database from 'better-sqlite3';
import type { ExternalIdentity, ExternalIdentityInput, IdentityLogger } from './types.js';

interface IdentityRow {
  readonly user_id: number;
  readonly integration: string;
  readonly external_id: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly updated_at: string;
}

const COLUMNS = 'user_id, integration, external_id, username, email, updated_at';

export function toIdentity(row: IdentityRow): ExternalIdentity {
  return {
    userId: row.user_id,
    integration: row.integration,
    externalId: row.external_id,
    username: row.username,
    email: row.email,
    updatedAt: row.updated_at,
  };
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Records that `userId` is `externalId` in `integration`. An external id that previously
 * belonged to another user moves to this one; a user's previous id for the integration is replaced.
 */
export function upsertIdentity(
  db: Database.Database,
  input: ExternalIdentityInput,
  logger?: IdentityLogger,
): void {
  const externalId = input.externalId.trim();
  if (externalId.length === 0) {
    return;
  }
  const username = clean(input.username);
  const email = clean(input.email);
  const now = new Date().toISOString();
  const tx = db.transaction((): number | null => {
    const owner = db
      .prepare<[string, string], { user_id: number }>(
        'SELECT user_id FROM external_identities WHERE integration = ? AND external_id = ?',
      )
      .get(input.integration, externalId);
    let displaced: number | null = null;
    if (owner && owner.user_id !== input.userId) {
      db.prepare('DELETE FROM external_identities WHERE integration = ? AND external_id = ?').run(
        input.integration,
        externalId,
      );
      displaced = owner.user_id;
    }
    db.prepare(
      `INSERT INTO external_identities (user_id, integration, external_id, username, email, updated_at, source)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, integration) DO UPDATE SET
         external_id = excluded.external_id,
         username = excluded.username,
         email = excluded.email,
         updated_at = excluded.updated_at,
         source = excluded.source`,
    ).run(input.userId, input.integration, externalId, username, email, now, input.source ?? 'linker');
    return displaced;
  });
  const displaced = tx();
  if (displaced !== null) {
    logger?.info(
      { integration: input.integration, userId: input.userId, previousUserId: displaced },
      'External identity moved to a different user',
    );
  }
}

export function getIdentity(
  db: Database.Database,
  userId: number,
  integration: string,
): ExternalIdentity | null {
  const row = db
    .prepare<[number, string], IdentityRow>(
      `SELECT ${COLUMNS} FROM external_identities WHERE user_id = ? AND integration = ?`,
    )
    .get(userId, integration);
  return row ? toIdentity(row) : null;
}

export function listIdentities(db: Database.Database, userId: number): ExternalIdentity[] {
  return db
    .prepare<[number], IdentityRow>(
      `SELECT ${COLUMNS} FROM external_identities WHERE user_id = ? ORDER BY integration`,
    )
    .all(userId)
    .map(toIdentity);
}
