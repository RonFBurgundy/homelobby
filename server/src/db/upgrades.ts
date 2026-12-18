import type Database from 'better-sqlite3';
import type {
  CreateDonationLinkRequest,
  CreateUpgradeGoalRequest,
  DonationLink,
  DonationProvider,
  UpdateDonationLinkRequest,
  UpdateUpgradeGoalRequest,
  UpgradeGoal,
  UpgradeGoalStatus,
} from '@homelobby/shared';

interface UpgradeGoalRow {
  readonly id: number;
  readonly title: string;
  readonly description: string;
  readonly target_cents: number;
  readonly current_cents: number;
  readonly status: UpgradeGoalStatus;
  readonly priority: number;
  readonly completed_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface DonationLinkRow {
  readonly id: number;
  readonly label: string;
  readonly provider: DonationProvider;
  readonly url: string;
  readonly description: string;
  readonly sort_order: number;
  readonly enabled: number;
  readonly created_at: string;
  readonly updated_at: string;
}

const UPGRADE_GOAL_COLUMNS = `
  id,
  title,
  description,
  target_cents,
  current_cents,
  status,
  priority,
  completed_at,
  created_at,
  updated_at
`;

const DONATION_LINK_COLUMNS = `
  id,
  label,
  provider,
  url,
  description,
  sort_order,
  enabled,
  created_at,
  updated_at
`;

function mapUpgradeGoal(row: UpgradeGoalRow): UpgradeGoal {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    targetCents: row.target_cents,
    currentCents: row.current_cents,
    status: row.status,
    priority: row.priority,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDonationLink(row: DonationLinkRow): DonationLink {
  return {
    id: row.id,
    label: row.label,
    provider: row.provider,
    url: row.url,
    description: row.description,
    sortOrder: row.sort_order,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listUpgradeGoals(db: Database.Database): UpgradeGoal[] {
  const stmt = db.prepare<[], UpgradeGoalRow>(`
    SELECT ${UPGRADE_GOAL_COLUMNS}
    FROM upgrade_goals
    ORDER BY priority ASC, id ASC
  `);
  return stmt.all().map(mapUpgradeGoal);
}

export function getUpgradeGoalById(db: Database.Database, id: number): UpgradeGoal | null {
  const stmt = db.prepare<[number], UpgradeGoalRow>(`
    SELECT ${UPGRADE_GOAL_COLUMNS}
    FROM upgrade_goals
    WHERE id = ?
  `);
  const row = stmt.get(id);
  return row ? mapUpgradeGoal(row) : null;
}

export function createUpgradeGoal(
  db: Database.Database,
  input: CreateUpgradeGoalRequest,
): UpgradeGoal {
  const now = new Date().toISOString();
  const completedAt = input.status === 'installed' ? now : null;

  const stmt = db.prepare<
    [string, string, number, number, UpgradeGoalStatus, number, string | null, string, string],
    UpgradeGoalRow
  >(`
    INSERT INTO upgrade_goals (
      title,
      description,
      target_cents,
      current_cents,
      status,
      priority,
      completed_at,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING ${UPGRADE_GOAL_COLUMNS}
  `);

  const row = stmt.get(
    input.title,
    input.description,
    input.targetCents,
    input.currentCents,
    input.status,
    input.priority,
    completedAt,
    now,
    now,
  );

  if (!row) {
    throw new Error('Failed to create upgrade goal');
  }

  return mapUpgradeGoal(row);
}

export function updateUpgradeGoal(
  db: Database.Database,
  id: number,
  input: UpdateUpgradeGoalRequest,
): UpgradeGoal | null {
  const existing = getUpgradeGoalById(db, id);
  if (!existing) {
    return null;
  }

  const now = new Date().toISOString();
  const title = input.title ?? existing.title;
  const description = input.description ?? existing.description;
  const targetCents = input.targetCents ?? existing.targetCents;
  const currentCents = input.currentCents ?? existing.currentCents;
  const status = input.status ?? existing.status;
  const priority = input.priority ?? existing.priority;

  let completedAt = existing.completedAt;
  if (existing.status !== 'installed' && status === 'installed') {
    completedAt = now;
  } else if (existing.status === 'installed' && status !== 'installed') {
    completedAt = null;
  }

  const stmt = db.prepare<
    [
      string,
      string,
      number,
      number,
      UpgradeGoalStatus,
      number,
      string | null,
      string,
      number,
    ],
    UpgradeGoalRow
  >(`
    UPDATE upgrade_goals
    SET
      title = ?,
      description = ?,
      target_cents = ?,
      current_cents = ?,
      status = ?,
      priority = ?,
      completed_at = ?,
      updated_at = ?
    WHERE id = ?
    RETURNING ${UPGRADE_GOAL_COLUMNS}
  `);

  const row = stmt.get(
    title,
    description,
    targetCents,
    currentCents,
    status,
    priority,
    completedAt,
    now,
    id,
  );

  return row ? mapUpgradeGoal(row) : null;
}

export function deleteUpgradeGoal(db: Database.Database, id: number): boolean {
  const stmt = db.prepare<[number]>('DELETE FROM upgrade_goals WHERE id = ?');
  const result = stmt.run(id);
  return result.changes > 0;
}

export function listDonationLinks(
  db: Database.Database,
  options?: { readonly includeDisabled?: boolean },
): DonationLink[] {
  const includeDisabled = options?.includeDisabled ?? false;
  const whereClause = includeDisabled ? '' : 'WHERE enabled = 1';
  const stmt = db.prepare<[], DonationLinkRow>(`
    SELECT ${DONATION_LINK_COLUMNS}
    FROM donation_links
    ${whereClause}
    ORDER BY sort_order ASC, id ASC
  `);
  return stmt.all().map(mapDonationLink);
}

export function getDonationLinkById(db: Database.Database, id: number): DonationLink | null {
  const stmt = db.prepare<[number], DonationLinkRow>(`
    SELECT ${DONATION_LINK_COLUMNS}
    FROM donation_links
    WHERE id = ?
  `);
  const row = stmt.get(id);
  return row ? mapDonationLink(row) : null;
}

export function createDonationLink(
  db: Database.Database,
  input: CreateDonationLinkRequest,
): DonationLink {
  const now = new Date().toISOString();

  const stmt = db.prepare<
    [string, DonationProvider, string, string, number, number, string, string],
    DonationLinkRow
  >(`
    INSERT INTO donation_links (
      label,
      provider,
      url,
      description,
      sort_order,
      enabled,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING ${DONATION_LINK_COLUMNS}
  `);

  const row = stmt.get(
    input.label,
    input.provider,
    input.url,
    input.description,
    input.sortOrder,
    input.enabled ? 1 : 0,
    now,
    now,
  );

  if (!row) {
    throw new Error('Failed to create donation link');
  }

  return mapDonationLink(row);
}

export function updateDonationLink(
  db: Database.Database,
  id: number,
  input: UpdateDonationLinkRequest,
): DonationLink | null {
  const existing = getDonationLinkById(db, id);
  if (!existing) {
    return null;
  }

  const label = input.label ?? existing.label;
  const provider = input.provider ?? existing.provider;
  const url = input.url ?? existing.url;
  const description = input.description ?? existing.description;
  const sortOrder = input.sortOrder ?? existing.sortOrder;
  const enabled = input.enabled ?? existing.enabled;
  const updatedAt = new Date().toISOString();

  const stmt = db.prepare<
    [string, DonationProvider, string, string, number, number, string, number],
    DonationLinkRow
  >(`
    UPDATE donation_links
    SET
      label = ?,
      provider = ?,
      url = ?,
      description = ?,
      sort_order = ?,
      enabled = ?,
      updated_at = ?
    WHERE id = ?
    RETURNING ${DONATION_LINK_COLUMNS}
  `);

  const row = stmt.get(
    label,
    provider,
    url,
    description,
    sortOrder,
    enabled ? 1 : 0,
    updatedAt,
    id,
  );

  return row ? mapDonationLink(row) : null;
}

export function deleteDonationLink(db: Database.Database, id: number): boolean {
  const stmt = db.prepare<[number]>('DELETE FROM donation_links WHERE id = ?');
  const result = stmt.run(id);
  return result.changes > 0;
}
