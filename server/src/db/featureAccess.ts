import type Database from 'better-sqlite3';

interface UserFeatureDenialRow {
  readonly user_id: number;
  readonly feature_id: string;
}

export function listUserFeatureDenials(db: Database.Database): Map<number, Set<string>> {
  const rows = db
    .prepare<[], UserFeatureDenialRow>('SELECT user_id, feature_id FROM user_feature_denials')
    .all();
  const map = new Map<number, Set<string>>();
  for (const row of rows) {
    let set = map.get(row.user_id);
    if (!set) {
      set = new Set<string>();
      map.set(row.user_id, set);
    }
    set.add(row.feature_id);
  }
  return map;
}

export function replaceUserDeniedFeatures(
  db: Database.Database,
  userId: number,
  featureIds: readonly string[],
): void {
  const deleteStmt = db.prepare<[number]>('DELETE FROM user_feature_denials WHERE user_id = ?');
  const insertStmt = db.prepare<[number, string, string, string]>(
    'INSERT INTO user_feature_denials (user_id, feature_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
  );
  const now = new Date().toISOString();
  const uniqueIds = new Set(featureIds);

  const tx = db.transaction(() => {
    deleteStmt.run(userId);
    for (const featureId of uniqueIds) {
      insertStmt.run(userId, featureId, now, now);
    }
  });
  tx();
}
