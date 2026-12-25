import type { Migration } from './types.js';

export const migration: Migration = {
  version: 45,
  name: '045_identity_hardening',
  up: (db) => {
    db.exec(`
      ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN subject TEXT;
      ALTER TABLE user_auth_identities ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
      -- plex.tv account emails are verified; other providers are treated as unverified until their next sign-in.
      UPDATE user_auth_identities SET email_verified = 1 WHERE provider = 'plex' AND email IS NOT NULL;
      UPDATE users SET email_verified = 1 WHERE auth_provider = 'plex' AND email IS NOT NULL;
      UPDATE users SET subject = (
        SELECT users.auth_provider || ':' || MIN(i.external_id)
        FROM user_auth_identities i
        WHERE i.user_id = users.id AND i.provider = users.auth_provider
      );
    `);
    const rows = db
      .prepare<[], { readonly id: number; readonly username: string; readonly auth_provider: string }>(
        'SELECT id, username, auth_provider FROM users ORDER BY id ASC',
      )
      .all();
    const seen = new Set<string>();
    const rename = db.prepare<[string, number]>('UPDATE users SET username = ? WHERE id = ?');
    for (const row of rows) {
      const key = row.username.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        continue;
      }
      let n = 1;
      let candidate = `${row.username}-${row.auth_provider}`;
      while (seen.has(candidate.toLowerCase())) {
        n += 1;
        candidate = `${row.username}-${row.auth_provider}-${n}`;
      }
      seen.add(candidate.toLowerCase());
      rename.run(candidate, row.id);
    }
    db.exec(`
      CREATE UNIQUE INDEX idx_users_username_lower ON users(lower(username));
      CREATE UNIQUE INDEX idx_users_subject ON users(subject);
    `);
  },
};
