import type Database from 'better-sqlite3';
import type { AuthUser, QuotaBucket } from '@homelobby/shared';

export interface QuotaCountContext {
  readonly db: Database.Database;
  readonly userId: number;
  /** ISO timestamp marking the start of the rolling window. */
  readonly sinceIso: string;
}

/**
 * A quota definition lets an integration without native quotas opt into
 * Home Lobby-enforced request limits. Limits come from env by convention.
 */
export interface LocalQuotaDefinition {
  /** Slug, [a-z0-9_]+ */
  readonly integration: string;
  readonly integrationLabel: string;
  /** Slug, [a-z0-9_]+ */
  readonly kind: string;
  readonly kindLabel: string;
  readonly countUsed: (ctx: QuotaCountContext) => number;
}

export interface QuotaRegistry {
  register(def: LocalQuotaDefinition): void;
  list(): readonly LocalQuotaDefinition[];
  get(integration: string, kind: string): LocalQuotaDefinition | undefined;
}

export type QuotaEnv = Readonly<Record<string, string | undefined>>;

export interface QuotaLimits {
  /** null = unlimited, 0 = disabled. */
  limitFor(integration: string, kind: string): number | null;
  daysFor(integration: string): number;
}

export type QuotaCheckResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

export interface LocalQuotaBucketSummary {
  readonly kind: string;
  readonly label: string;
  readonly bucket: QuotaBucket;
}

export interface LocalQuotaIntegrationSummary {
  readonly integration: string;
  readonly label: string;
  readonly buckets: readonly LocalQuotaBucketSummary[];
}

export interface QuotaService {
  getBucket(user: AuthUser, integration: string, kind: string): QuotaBucket;
  summary(user: AuthUser): LocalQuotaIntegrationSummary[];
  check(user: AuthUser, integration: string, kind: string): QuotaCheckResult;
}

export interface QuotaLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}
