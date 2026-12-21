import type Database from 'better-sqlite3';

interface UserFeatureDenialRow {
  readonly plex_user_id: string;
  readonly feature_id: string;
}

export function listUserFeatureDenials(db: Database.Database): Map<string, Set<string>> {
  const rows = db
    .prepare<[], UserFeatureDenialRow>('SELECT plex_user_id, feature_id FROM user_feature_denials')
    .all();
  const map = new Map<string, Set<string>>();
  for (const row of rows) {
    let set = map.get(row.plex_user_id);
    if (!set) {
      set = new Set<string>();
      map.set(row.plex_user_id, set);
    }
    set.add(row.feature_id);
  }
  return map;
}

export function replaceUserDeniedFeatures(
  db: Database.Database,
  plexUserId: string,
  featureIds: readonly string[],
): void {
  const deleteStmt = db.prepare<[string]>('DELETE FROM user_feature_denials WHERE plex_user_id = ?');
  const insertStmt = db.prepare<[string, string, string, string]>(
    'INSERT INTO user_feature_denials (plex_user_id, feature_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
  );
  const now = new Date().toISOString();
  const uniqueIds = new Set(featureIds);

  const tx = db.transaction(() => {
    deleteStmt.run(plexUserId);
    for (const featureId of uniqueIds) {
      insertStmt.run(plexUserId, featureId, now, now);
    }
  });
  tx();
}
