import type Database from 'better-sqlite3';

interface UserFeatureDenialRow {
  readonly subject: string;
  readonly feature_id: string;
}

export function listUserFeatureDenials(db: Database.Database): Map<string, Set<string>> {
  const rows = db
    .prepare<[], UserFeatureDenialRow>('SELECT subject, feature_id FROM user_feature_denials')
    .all();
  const map = new Map<string, Set<string>>();
  for (const row of rows) {
    let set = map.get(row.subject);
    if (!set) {
      set = new Set<string>();
      map.set(row.subject, set);
    }
    set.add(row.feature_id);
  }
  return map;
}

export function replaceUserDeniedFeatures(
  db: Database.Database,
  subject: string,
  featureIds: readonly string[],
): void {
  const deleteStmt = db.prepare<[string]>('DELETE FROM user_feature_denials WHERE subject = ?');
  const insertStmt = db.prepare<[string, string, string, string]>(
    'INSERT INTO user_feature_denials (subject, feature_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
  );
  const now = new Date().toISOString();
  const uniqueIds = new Set(featureIds);

  const tx = db.transaction(() => {
    deleteStmt.run(subject);
    for (const featureId of uniqueIds) {
      insertStmt.run(subject, featureId, now, now);
    }
  });
  tx();
}
