import type Database from 'better-sqlite3';
import {
  OnboardingActionSchema,
  OnboardingExtraLinkSchema,
  OnboardingPlacementSchema,
  type OnboardingAction,
  type OnboardingCreate,
  type OnboardingExtraLink,
} from '@homelobby/shared';
import type { OnboardingLogger } from './types.js';

export interface OnboardingOverride {
  readonly enabled: boolean | null;
  readonly title: string | null;
  readonly body: string | null;
  readonly actionLabel: string | null;
  readonly action: OnboardingAction | null;
  readonly extraLinks: readonly OnboardingExtraLink[] | null;
  readonly placements: readonly string[] | null;
}

interface OverrideRow {
  readonly template_id: string;
  readonly enabled: number | null;
  readonly title_override: string | null;
  readonly body_override: string | null;
  readonly action_label_override: string | null;
  readonly action_override: string | null;
  readonly extra_links_override: string | null;
  readonly placements_override: string | null;
}

export interface CustomTemplateRow {
  readonly template_id: string;
  readonly service_slug: string;
  readonly placements: string;
  readonly title: string;
  readonly body: string;
  readonly action_label: string;
  readonly action: string;
  readonly extra_links: string;
  readonly enabled: number;
  readonly sort_order: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CustomTemplate {
  readonly id: string;
  readonly serviceSlug: string;
  readonly placements: readonly string[];
  readonly title: string;
  readonly body: string;
  readonly actionLabel: string;
  readonly action: OnboardingAction;
  readonly extraLinks: readonly OnboardingExtraLink[];
  readonly enabledByDefault: boolean;
  isApplicable(): boolean;
}

function safeJsonParseAction(
  raw: string,
  context: string,
  logger?: OnboardingLogger,
): OnboardingAction | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const validated = OnboardingActionSchema.safeParse(parsed);
    if (!validated.success) {
      logger?.warn({ context }, '[onboarding/store] Invalid action JSON');
      return null;
    }
    return validated.data;
  } catch (err) {
    logger?.warn(
      { context, err: err instanceof Error ? err.message : String(err) },
      '[onboarding/store] Failed to parse action JSON',
    );
    return null;
  }
}

function safeJsonParseExtraLinks(
  raw: string,
  context: string,
  logger?: OnboardingLogger,
): readonly OnboardingExtraLink[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      logger?.warn({ context }, '[onboarding/store] Invalid extra_links JSON');
      return null;
    }
    const links: OnboardingExtraLink[] = [];
    for (const item of parsed) {
      const validated = OnboardingExtraLinkSchema.safeParse(item);
      if (!validated.success) {
        logger?.warn({ context }, '[onboarding/store] Invalid extra_links entry');
        return null;
      }
      links.push(validated.data);
    }
    return links;
  } catch (err) {
    logger?.warn(
      { context, err: err instanceof Error ? err.message : String(err) },
      '[onboarding/store] Failed to parse extra_links JSON',
    );
    return null;
  }
}

function safeJsonParsePlacements(
  raw: string,
  context: string,
  logger?: OnboardingLogger,
): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      logger?.warn({ context }, '[onboarding/store] Invalid placements JSON');
      return [];
    }
    const placements: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string') {
        placements.push(item);
      }
    }
    return placements;
  } catch (err) {
    logger?.warn(
      { context, err: err instanceof Error ? err.message : String(err) },
      '[onboarding/store] Failed to parse placements JSON',
    );
    return [];
  }
}

function safeJsonParseOverridePlacements(
  raw: string,
  context: string,
  logger?: OnboardingLogger,
): readonly string[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      logger?.warn({ context }, '[onboarding/store] Invalid placements_override JSON');
      return null;
    }
    const placements: string[] = [];
    for (const item of parsed) {
      const validated = OnboardingPlacementSchema.safeParse(item);
      if (!validated.success) {
        logger?.warn({ context }, '[onboarding/store] Invalid placements_override entry');
        continue;
      }
      if (!placements.includes(validated.data)) {
        placements.push(validated.data);
      }
    }
    if (placements.length === 0) {
      logger?.warn({ context }, '[onboarding/store] Empty placements_override after filtering');
      return null;
    }
    return placements;
  } catch (err) {
    logger?.warn(
      { context, err: err instanceof Error ? err.message : String(err) },
      '[onboarding/store] Failed to parse placements_override JSON',
    );
    return null;
  }
}

export function listOverrides(
  db: Database.Database,
  logger?: OnboardingLogger,
): Map<string, OnboardingOverride> {
  const rows = db
    .prepare<[], OverrideRow>(
      `SELECT template_id, enabled, title_override, body_override,
              action_label_override, action_override, extra_links_override,
              placements_override
       FROM service_onboarding`,
    )
    .all();
  return new Map(
    rows.map((r) => [
      r.template_id,
      {
        enabled: r.enabled === null ? null : r.enabled === 1,
        title: r.title_override,
        body: r.body_override,
        actionLabel: r.action_label_override,
        action:
          r.action_override === null
            ? null
            : safeJsonParseAction(r.action_override, r.template_id, logger),
        extraLinks:
          r.extra_links_override === null
            ? null
            : safeJsonParseExtraLinks(r.extra_links_override, r.template_id, logger),
        placements:
          r.placements_override === null
            ? null
            : safeJsonParseOverridePlacements(r.placements_override, r.template_id, logger),
      },
    ]),
  );
}

/** Merge a partial update; fields left undefined keep their stored value. */
export function saveOverride(
  db: Database.Database,
  templateId: string,
  patch: {
    enabled?: boolean | null;
    title?: string | null;
    body?: string | null;
    actionLabel?: string | null;
    action?: OnboardingAction | null;
    extraLinks?: readonly OnboardingExtraLink[] | null;
    placements?: readonly string[] | null;
  },
  logger?: OnboardingLogger,
): void {
  const current = listOverrides(db, logger).get(templateId) ?? {
    enabled: null,
    title: null,
    body: null,
    actionLabel: null,
    action: null,
    extraLinks: null,
    placements: null,
  };
  const next: OnboardingOverride = {
    enabled: patch.enabled === undefined ? current.enabled : patch.enabled,
    title: patch.title === undefined ? current.title : patch.title,
    body: patch.body === undefined ? current.body : patch.body,
    actionLabel: patch.actionLabel === undefined ? current.actionLabel : patch.actionLabel,
    action: patch.action === undefined ? current.action : patch.action,
    extraLinks: patch.extraLinks === undefined ? current.extraLinks : patch.extraLinks,
    placements: patch.placements === undefined ? current.placements : patch.placements,
  };
  if (
    next.enabled === null &&
    next.title === null &&
    next.body === null &&
    next.actionLabel === null &&
    next.action === null &&
    next.extraLinks === null &&
    next.placements === null
  ) {
    db.prepare('DELETE FROM service_onboarding WHERE template_id = ?').run(templateId);
    return;
  }
  db.prepare(
    `INSERT INTO service_onboarding (
       template_id, enabled, title_override, body_override,
       action_label_override, action_override, extra_links_override,
       placements_override, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(template_id) DO UPDATE SET
       enabled = excluded.enabled,
       title_override = excluded.title_override,
       body_override = excluded.body_override,
       action_label_override = excluded.action_label_override,
       action_override = excluded.action_override,
       extra_links_override = excluded.extra_links_override,
       placements_override = excluded.placements_override,
       updated_at = excluded.updated_at`,
  ).run(
    templateId,
    next.enabled === null ? null : next.enabled ? 1 : 0,
    next.title,
    next.body,
    next.actionLabel,
    next.action === null ? null : JSON.stringify(next.action),
    next.extraLinks === null ? null : JSON.stringify(next.extraLinks),
    next.placements === null ? null : JSON.stringify(next.placements),
    new Date().toISOString(),
  );
}

export function listCustomTemplates(
  db: Database.Database,
  logger?: OnboardingLogger,
): CustomTemplate[] {
  const rows = db
    .prepare<[], CustomTemplateRow>(
      `SELECT template_id, service_slug, placements, title, body, action_label,
              action, extra_links, enabled, sort_order, created_at, updated_at
       FROM service_onboarding_custom
       ORDER BY sort_order, created_at`,
    )
    .all();
  const result: CustomTemplate[] = [];
  for (const r of rows) {
    const action = safeJsonParseAction(r.action, r.template_id, logger);
    if (!action) {
      continue;
    }
    const placements = safeJsonParsePlacements(r.placements, r.template_id, logger);
    if (placements.length === 0) {
      continue;
    }
    const extraLinks = safeJsonParseExtraLinks(r.extra_links, r.template_id, logger) ?? [];
    result.push({
      id: r.template_id,
      serviceSlug: r.service_slug,
      placements,
      title: r.title,
      body: r.body,
      actionLabel: r.action_label,
      action,
      extraLinks,
      enabledByDefault: r.enabled === 1,
      isApplicable: () => true,
    });
  }
  return result;
}

export function saveCustomTemplate(db: Database.Database, input: OnboardingCreate): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO service_onboarding_custom (
       template_id, service_slug, placements, title, body,
       action_label, action, extra_links, enabled, created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(template_id) DO UPDATE SET
       service_slug = excluded.service_slug,
       placements = excluded.placements,
       title = excluded.title,
       body = excluded.body,
       action_label = excluded.action_label,
       action = excluded.action,
       extra_links = excluded.extra_links,
       enabled = excluded.enabled,
       updated_at = excluded.updated_at`,
  ).run(
    input.id,
    input.serviceSlug,
    JSON.stringify(input.placements),
    input.title,
    input.body,
    input.actionLabel,
    JSON.stringify(input.action),
    JSON.stringify(input.extraLinks ?? []),
    input.enabled === false ? 0 : 1,
    now,
    now,
  );
}

export function deleteCustomTemplate(db: Database.Database, templateId: string): boolean {
  const res = db
    .prepare('DELETE FROM service_onboarding_custom WHERE template_id = ?')
    .run(templateId);
  if (res.changes > 0) {
    db.prepare('DELETE FROM service_onboarding WHERE template_id = ?').run(templateId);
    return true;
  }
  return false;
}

export function updateCustomPlacements(
  db: Database.Database,
  templateId: string,
  placements: readonly string[],
): boolean {
  const res = db
    .prepare(
      'UPDATE service_onboarding_custom SET placements = ?, updated_at = ? WHERE template_id = ?',
    )
    .run(JSON.stringify(placements), new Date().toISOString(), templateId);
  return res.changes > 0;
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

export function listDismissals(db: Database.Database, userId: number): Map<string, string> {
  return new Map(
    db
      .prepare<[number], { template_id: string; dismissed_at: string }>(
        'SELECT template_id, dismissed_at FROM user_onboarding_dismissals WHERE user_id = ?',
      )
      .all(userId)
      .map((r) => [r.template_id, r.dismissed_at]),
  );
}

/** Idempotent. */
export function recordDismissal(db: Database.Database, userId: number, templateId: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO user_onboarding_dismissals (user_id, template_id, dismissed_at)
     VALUES (?, ?, ?)`,
  ).run(userId, templateId, new Date().toISOString());
}
