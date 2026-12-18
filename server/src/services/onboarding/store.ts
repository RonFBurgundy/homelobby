import type Database from 'better-sqlite3';

export interface OnboardingOverride {
  readonly enabled: boolean | null;
  readonly title: string | null;
  readonly body: string | null;
}

interface OverrideRow {
  readonly template_id: string;
  readonly enabled: number | null;
  readonly title_override: string | null;
  readonly body_override: string | null;
}

export function listOverrides(db: Database.Database): Map<string, OnboardingOverride> {
  const rows = db
    .prepare<[], OverrideRow>(
      'SELECT template_id, enabled, title_override, body_override FROM service_onboarding',
    )
    .all();
  return new Map(
    rows.map((r) => [
      r.template_id,
      {
        enabled: r.enabled === null ? null : r.enabled === 1,
        title: r.title_override,
        body: r.body_override,
      },
    ]),
  );
}

/** Merge a partial update; fields left undefined keep their stored value. */
export function saveOverride(
  db: Database.Database,
  templateId: string,
  patch: { enabled?: boolean | null; title?: string | null; body?: string | null },
): void {
  const current = listOverrides(db).get(templateId) ?? { enabled: null, title: null, body: null };
  const next: OnboardingOverride = {
    enabled: patch.enabled === undefined ? current.enabled : patch.enabled,
    title: patch.title === undefined ? current.title : patch.title,
    body: patch.body === undefined ? current.body : patch.body,
  };
  if (next.enabled === null && next.title === null && next.body === null) {
    db.prepare('DELETE FROM service_onboarding WHERE template_id = ?').run(templateId);
    return;
  }
  db.prepare(
    `INSERT INTO service_onboarding (template_id, enabled, title_override, body_override, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(template_id) DO UPDATE SET
       enabled = excluded.enabled,
       title_override = excluded.title_override,
       body_override = excluded.body_override,
       updated_at = excluded.updated_at`,
  ).run(
    templateId,
    next.enabled === null ? null : next.enabled ? 1 : 0,
    next.title,
    next.body,
    new Date().toISOString(),
  );
}

export function listDismissedTemplateIds(db: Database.Database, userId: number): Set<string> {
  return new Set(
    db
      .prepare<[number], { template_id: string }>(
        'SELECT template_id FROM user_onboarding_dismissals WHERE user_id = ?',
      )
      .all(userId)
      .map((r) => r.template_id),
  );
}

/** Idempotent. */
export function recordDismissal(db: Database.Database, userId: number, templateId: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO user_onboarding_dismissals (user_id, template_id, dismissed_at)
     VALUES (?, ?, ?)`,
  ).run(userId, templateId, new Date().toISOString());
}
