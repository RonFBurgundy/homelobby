import type { QuotaEnv, QuotaLimits, QuotaLogger, QuotaRegistry } from './types.js';

export const DEFAULT_QUOTA_DAYS = 7;
const MAX_QUOTA_DAYS = 365;

export function limitEnvName(integration: string, kind: string): string {
  return `REQUEST_LIMIT_${integration.toUpperCase()}_${kind.toUpperCase()}`;
}

export function daysEnvName(integration: string): string {
  return `REQUEST_LIMIT_DAYS_${integration.toUpperCase()}`;
}

function parseIntStrict(raw: string): number | null {
  return /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
}

/**
 * Resolves limits by naming convention for registered definitions only.
 * Unset/empty = unlimited, invalid = unlimited plus a structured warning.
 */
export function resolveQuotaLimits(
  registry: QuotaRegistry,
  env: QuotaEnv,
  logger?: QuotaLogger,
): QuotaLimits {
  const limits = new Map<string, number | null>();
  const days = new Map<string, number>();

  for (const def of registry.list()) {
    const limitName = limitEnvName(def.integration, def.kind);
    const rawLimit = env[limitName]?.trim() ?? '';
    let limit: number | null = null;
    if (rawLimit !== '') {
      limit = parseIntStrict(rawLimit);
      if (limit === null) {
        logger?.warn({ envVar: limitName }, 'Invalid request limit; treating as unlimited');
      }
    }
    limits.set(`${def.integration}/${def.kind}`, limit);

    if (!days.has(def.integration)) {
      const daysName = daysEnvName(def.integration);
      const rawDays = env[daysName]?.trim() ?? '';
      let value = DEFAULT_QUOTA_DAYS;
      if (rawDays !== '') {
        const parsed = parseIntStrict(rawDays);
        if (parsed !== null && parsed >= 1 && parsed <= MAX_QUOTA_DAYS) {
          value = parsed;
        } else {
          logger?.warn(
            { envVar: daysName, default: DEFAULT_QUOTA_DAYS },
            'Invalid request limit window; using default',
          );
        }
      }
      days.set(def.integration, value);
    }
  }

  return {
    limitFor: (integration, kind) => limits.get(`${integration}/${kind}`) ?? null,
    daysFor: (integration) => days.get(integration) ?? DEFAULT_QUOTA_DAYS,
  };
}
