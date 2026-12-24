import type Database from 'better-sqlite3';
import { warnCorruptValue } from './corruptData.js';
import { z } from 'zod';
import {
  ServiceCategorySchema,
  LaunchLinkVisibilitySchema,
  isNonPublicUrl,
  launchLinkVisibleToUsers,
  type LaunchLinkVisibility,
  ServiceAppLinkSchema,
  ServiceExtraLinkSchema,
  type AdminServiceItem,
  type AuthUser,
  type CreateServiceRequest,
  type ServiceAppLink,
  type ServiceCategory,
  type ServiceExtraLink,
  type ServiceIcon,
  type ServiceItem,
  type ServiceVisibility,
  type UpdateServiceRequest,
} from '@homelobby/shared';

const AllowedSubjectsDbSchema = z.array(z.string());
const CategoriesDbSchema = z.array(ServiceCategorySchema);
const ExtraLinksDbSchema = z.array(ServiceExtraLinkSchema);
const AppLinksDbSchema = z.array(ServiceAppLinkSchema);

interface PublicServiceRow {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly category: ServiceCategory;
  readonly categories: string;
  readonly launch_url: string;
  readonly launch_link_visibility: string;
  readonly action_label: string;
  readonly extra_links: string;
  readonly app_links: string;
  readonly icon: ServiceIcon;
  readonly visibility: ServiceVisibility;
  readonly allowed_subjects: string;
  readonly sort_order: number;
  readonly enabled: number;
}

interface ServiceRow extends PublicServiceRow {
  readonly health_probe_url: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const ADMIN_SERVICE_COLUMNS = `
  id,
  slug,
  name,
  description,
  category,
  categories,
  launch_url,
  launch_link_visibility,
  action_label,
  extra_links,
  app_links,
  health_probe_url,
  icon,
  visibility,
  allowed_subjects,
  sort_order,
  enabled,
  created_at,
  updated_at
`;

export class DuplicateServiceSlugError extends Error {
  readonly slug: string;

  constructor(slug: string) {
    super(`Service slug "${slug}" already exists`);
    this.name = 'DuplicateServiceSlugError';
    this.slug = slug;
  }
}

function isUniqueSlugError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const code = 'code' in err && typeof err.code === 'string' ? err.code : '';
  return (
    (code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT') &&
    err.message.includes('services.slug')
  );
}

function parseAllowedSubjects(raw: string, rowId: number): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = AllowedSubjectsDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue('services', 'allowed_subjects', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue('services', 'allowed_subjects', rowId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

function serializeAllowedSubjects(ids: readonly string[]): string {
  return JSON.stringify(Array.from(new Set(ids)));
}

function normalizeCategories(
  categories: readonly ServiceCategory[] | undefined,
  category: ServiceCategory | undefined,
  fallback?: readonly ServiceCategory[],
): ServiceCategory[] {
  const source =
    categories && categories.length > 0
      ? categories
      : category !== undefined
        ? [category]
        : fallback && fallback.length > 0
          ? fallback
          : (['other'] as const);
  const unique = Array.from(new Set(source));
  return unique.length > 0 ? unique : ['other'];
}

function parseCategories(
  raw: string,
  fallbackCategory: ServiceCategory,
  rowId: number,
): ServiceCategory[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = CategoriesDbSchema.safeParse(parsed);
    if (result.success && result.data.length > 0) {
      return Array.from(new Set(result.data));
    }
    warnCorruptValue('services', 'categories', rowId, 'schema_mismatch');
  } catch (err) {
    // Falls back to the primary category column.
    warnCorruptValue('services', 'categories', rowId, err instanceof Error ? err.name : 'parse_error');
  }
  return [fallbackCategory];
}

function parseExtraLinks(raw: string, rowId: number): ServiceExtraLink[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = ExtraLinksDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue('services', 'extra_links', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue('services', 'extra_links', rowId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

function parseAppLinks(raw: string, rowId: number): ServiceAppLink[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = AppLinksDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue('services', 'app_links', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue('services', 'app_links', rowId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

function parseLaunchLinkVisibility(raw: string, rowId: number): LaunchLinkVisibility {
  const result = LaunchLinkVisibilitySchema.safeParse(raw);
  if (result.success) {
    return result.data;
  }
  warnCorruptValue('services', 'launch_link_visibility', rowId, 'schema_mismatch');
  return 'auto';
}

function mapServiceItem(row: PublicServiceRow, viewerIsAdmin: boolean): ServiceItem {
  const categories = parseCategories(row.categories, row.category, row.id);
  const primaryCategory = categories[0] ?? row.category;
  const actionLabel = row.action_label.trim() || 'Open';
  const usersCanSee = launchLinkVisibleToUsers(
    parseLaunchLinkVisibility(row.launch_link_visibility, row.id),
    row.launch_url,
  );
  const extraLinks = parseExtraLinks(row.extra_links, row.id);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: primaryCategory,
    categories,
    launchUrl: viewerIsAdmin || usersCanSee ? row.launch_url : null,
    launchLinkUsersCanSee: usersCanSee,
    actionLabel,
    extraLinks: viewerIsAdmin ? extraLinks : extraLinks.filter((link) => !isNonPublicUrl(link.url)),
    appLinks: parseAppLinks(row.app_links, row.id),
    icon: row.icon,
    visibility: row.visibility,
    sortOrder: row.sort_order,
    enabled: row.enabled === 1,
  };
}

function mapAdminServiceItem(row: ServiceRow): AdminServiceItem {
  return {
    ...mapServiceItem(row, true),
    launchUrl: row.launch_url,
    launchLinkVisibility: parseLaunchLinkVisibility(row.launch_link_visibility, row.id),
    healthProbeUrl: row.health_probe_url,
    allowedSubjects: parseAllowedSubjects(row.allowed_subjects, row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every `<provider>:<externalId>` subject the user can sign in as (primary subject plus linked identities). */
export function listUserSubjects(db: Database.Database, user: Pick<AuthUser, 'id' | 'subject'>): string[] {
  const rows = db
    .prepare<[number], { readonly provider: string; readonly external_id: string }>(
      'SELECT provider, external_id FROM user_auth_identities WHERE user_id = ?',
    )
    .all(user.id);
  const subjects = new Set(rows.map((row) => `${row.provider}:${row.external_id}`));
  if (user.subject) {
    subjects.add(user.subject);
  }
  return [...subjects];
}

/** True when any of the user's identities is on the service's subject allowlist. */
export function userIsAllowlisted(
  db: Database.Database,
  user: Pick<AuthUser, 'id' | 'subject'>,
  allowedSubjects: readonly string[],
): boolean {
  if (allowedSubjects.length === 0) {
    return false;
  }
  const allowed = new Set(allowedSubjects);
  return listUserSubjects(db, user).some((subject) => allowed.has(subject));
}

export function listVisibleServicesForUser(db: Database.Database, user: AuthUser): ServiceItem[] {
  const stmt = db.prepare<[], PublicServiceRow>(`
    SELECT
      id,
      slug,
      name,
      description,
      category,
      categories,
      launch_url,
      launch_link_visibility,
      action_label,
      extra_links,
      app_links,
      icon,
      visibility,
      allowed_subjects,
      sort_order,
      enabled
    FROM services
    WHERE enabled = 1
    ORDER BY sort_order ASC, id ASC
  `);

  const rows = stmt.all();

  if (user.role === 'admin') {
    return rows.map((row) => mapServiceItem(row, true));
  }

  return rows
    .filter((row) => {
      if (row.visibility === 'all_users') {
        return true;
      }
      if (row.visibility === 'allowlist') {
        return userIsAllowlisted(db, user, parseAllowedSubjects(row.allowed_subjects, row.id));
      }
      return false;
    })
    .map((row) => mapServiceItem(row, false));
}

export function listAllAdminServices(db: Database.Database): AdminServiceItem[] {
  const stmt = db.prepare<[], ServiceRow>(`
    SELECT ${ADMIN_SERVICE_COLUMNS}
    FROM services
    ORDER BY sort_order ASC, id ASC
  `);

  return stmt.all().map(mapAdminServiceItem);
}

export function getAdminServiceById(db: Database.Database, id: number): AdminServiceItem | null {
  const stmt = db.prepare<[number], ServiceRow>(`
    SELECT ${ADMIN_SERVICE_COLUMNS}
    FROM services
    WHERE id = ?
  `);

  const row = stmt.get(id);
  return row ? mapAdminServiceItem(row) : null;
}

export function getAdminServiceBySlug(
  db: Database.Database,
  slug: string,
): AdminServiceItem | null {
  const stmt = db.prepare<[string], ServiceRow>(`
    SELECT ${ADMIN_SERVICE_COLUMNS}
    FROM services
    WHERE slug = ?
  `);

  const row = stmt.get(slug);
  return row ? mapAdminServiceItem(row) : null;
}

export type CreateServiceInput = Omit<CreateServiceRequest, 'actionLabel' | 'extraLinks' | 'appLinks' | 'launchLinkVisibility'> & {
  readonly launchLinkVisibility?: LaunchLinkVisibility;
  readonly actionLabel?: string;
  readonly extraLinks?: readonly ServiceExtraLink[];
  readonly appLinks?: readonly ServiceAppLink[];
};

export function createService(
  db: Database.Database,
  input: CreateServiceInput,
): AdminServiceItem {
  const now = new Date().toISOString();
  const categories = normalizeCategories(input.categories, input.category);
  const primaryCategory = categories[0] ?? 'other';
  const actionLabel = (input.actionLabel ?? 'Open').trim() || 'Open';
  const extraLinks = input.extraLinks ?? [];
  const appLinks = input.appLinks ?? [];

  const stmt = db.prepare<
    [
      string,
      string,
      string,
      ServiceCategory,
      string,
      string,
      string,
      string,
      string,
      string,
      string | null,
      ServiceIcon,
      ServiceVisibility,
      string,
      number,
      number,
      string,
      string,
    ],
    ServiceRow
  >(`
    INSERT INTO services (
      slug,
      name,
      description,
      category,
      categories,
      launch_url,
      launch_link_visibility,
      action_label,
      extra_links,
      app_links,
      health_probe_url,
      icon,
      visibility,
      allowed_subjects,
      sort_order,
      enabled,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING ${ADMIN_SERVICE_COLUMNS}
  `);

  try {
    const row = stmt.get(
      input.slug,
      input.name,
      input.description,
      primaryCategory,
      JSON.stringify(categories),
      input.launchUrl,
      input.launchLinkVisibility ?? 'auto',
      actionLabel,
      JSON.stringify(extraLinks),
      JSON.stringify(appLinks),
      input.healthProbeUrl,
      input.icon,
      input.visibility,
      serializeAllowedSubjects(input.allowedSubjects),
      input.sortOrder,
      input.enabled ? 1 : 0,
      now,
      now,
    );

    if (!row) {
      throw new Error('Failed to create service');
    }

    return mapAdminServiceItem(row);
  } catch (err) {
    if (isUniqueSlugError(err)) {
      throw new DuplicateServiceSlugError(input.slug);
    }
    throw err;
  }
}

export function updateService(
  db: Database.Database,
  id: number,
  input: UpdateServiceRequest,
): AdminServiceItem | null {
  const existing = getAdminServiceById(db, id);
  if (!existing) {
    return null;
  }

  const slug = input.slug ?? existing.slug;
  const name = input.name ?? existing.name;
  const description = input.description ?? existing.description;
  const categories = normalizeCategories(input.categories, input.category, existing.categories);
  const category = categories[0] ?? existing.category;
  const launchUrl = input.launchUrl ?? existing.launchUrl;
  const launchLinkVisibility = input.launchLinkVisibility ?? existing.launchLinkVisibility;
  const actionLabel = (input.actionLabel ?? existing.actionLabel).trim() || 'Open';
  const extraLinks = input.extraLinks ?? existing.extraLinks;
  const appLinks = input.appLinks ?? existing.appLinks;
  const healthProbeUrl =
    input.healthProbeUrl !== undefined ? input.healthProbeUrl : existing.healthProbeUrl;
  const icon = input.icon ?? existing.icon;
  const visibility = input.visibility ?? existing.visibility;
  const allowedSubjects = input.allowedSubjects ?? existing.allowedSubjects;
  const sortOrder = input.sortOrder ?? existing.sortOrder;
  const enabled = input.enabled ?? existing.enabled;
  const updatedAt = new Date().toISOString();

  const stmt = db.prepare<
    [
      string,
      string,
      string,
      ServiceCategory,
      string,
      string,
      string,
      string,
      string,
      string,
      string | null,
      ServiceIcon,
      ServiceVisibility,
      string,
      number,
      number,
      string,
      number,
    ],
    ServiceRow
  >(`
    UPDATE services
    SET
      slug = ?,
      name = ?,
      description = ?,
      category = ?,
      categories = ?,
      launch_url = ?,
      launch_link_visibility = ?,
      action_label = ?,
      extra_links = ?,
      app_links = ?,
      health_probe_url = ?,
      icon = ?,
      visibility = ?,
      allowed_subjects = ?,
      sort_order = ?,
      enabled = ?,
      updated_at = ?
    WHERE id = ?
    RETURNING ${ADMIN_SERVICE_COLUMNS}
  `);

  try {
    const row = stmt.get(
      slug,
      name,
      description,
      category,
      JSON.stringify(categories),
      launchUrl,
      launchLinkVisibility,
      actionLabel,
      JSON.stringify(extraLinks),
      JSON.stringify(appLinks),
      healthProbeUrl,
      icon,
      visibility,
      serializeAllowedSubjects(allowedSubjects),
      sortOrder,
      enabled ? 1 : 0,
      updatedAt,
      id,
    );

    return row ? mapAdminServiceItem(row) : null;
  } catch (err) {
    if (isUniqueSlugError(err)) {
      throw new DuplicateServiceSlugError(slug);
    }
    throw err;
  }
}

export function deleteService(db: Database.Database, id: number): boolean {
  const stmt = db.prepare<[number]>('DELETE FROM services WHERE id = ?');
  const result = stmt.run(id);
  return result.changes > 0;
}
