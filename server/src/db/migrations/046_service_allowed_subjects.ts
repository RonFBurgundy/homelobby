import type { Migration } from './types.js';

export const migration: Migration = {
  version: 46,
  name: '046_service_allowed_subjects',
  up: (db) => {
    db.exec(`ALTER TABLE services ADD COLUMN allowed_subjects TEXT NOT NULL DEFAULT '[]';`);
    // The legacy column (Plex user ids) is read only here; allowlists are keyed by provider subject now.
    const rows = db
      .prepare<[], { readonly id: number; readonly allowed_plex_user_ids: string }>(
        'SELECT id, allowed_plex_user_ids FROM services',
      )
      .all();
    const write = db.prepare<[string, number]>('UPDATE services SET allowed_subjects = ? WHERE id = ?');
    for (const row of rows) {
      let ids: unknown;
      try {
        ids = JSON.parse(row.allowed_plex_user_ids);
      } catch (err) {
        console.warn('[migration 046] unreadable allowed_plex_user_ids; allowlist left empty', {
          serviceId: row.id,
          reason: err instanceof Error ? err.name : 'parse_error',
        });
        continue;
      }
      if (!Array.isArray(ids)) {
        continue;
      }
      const subjects = Array.from(
        new Set(
          ids
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .map((id) => `plex:${id.trim()}`),
        ),
      );
      if (subjects.length > 0) {
        write.run(JSON.stringify(subjects), row.id);
      }
    }
  },
};
