import type Database from 'better-sqlite3';
import type { AdminServiceItem, EnvServiceSyncResponse } from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { createService, getAdminServiceBySlug } from '../db/services.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import type { IntegrationRegistry } from '../integrations/registry.js';
import { validateServiceUrl } from '../security/ssrf.js';

/**
 * Idempotently seeds missing launchpad services from configured environment URLs.
 * Existing services (matched by slug) are never overwritten.
 */
export function syncServicesFromEnv(
  db: Database.Database,
  config: AppConfig,
  integrations: IntegrationRegistry = createDefaultIntegrationRegistry(),
): EnvServiceSyncResponse {
  const created: AdminServiceItem[] = [];
  const skippedSlugs: string[] = [];

  for (const blueprint of integrations.blueprints(config)) {
    const trimmedUrl = blueprint.getUrl(config, blueprint.env).trim();
    if (trimmedUrl === '') {
      continue;
    }

    const baseValidation = validateServiceUrl(trimmedUrl);
    if (!baseValidation.ok) {
      continue;
    }

    const launchUrl = trimmedUrl.replace(/\/+$/, '');
    const candidateProbeUrl = blueprint.healthProbePath
      ? `${launchUrl}${blueprint.healthProbePath}`
      : launchUrl;
    const probeValidation = validateServiceUrl(candidateProbeUrl);
    const healthProbeUrl = probeValidation.ok ? candidateProbeUrl : launchUrl;

    const existing = getAdminServiceBySlug(db, blueprint.slug);
    if (existing !== null) {
      skippedSlugs.push(blueprint.slug);
      continue;
    }

    const service = createService(db, {
      slug: blueprint.slug,
      name: blueprint.name,
      description: blueprint.description,
      categories: [...blueprint.categories],
      launchUrl,
      actionLabel: blueprint.actionLabel,
      extraLinks: [],
      healthProbeUrl,
      icon: blueprint.icon,
      visibility: blueprint.visibility,
      allowedPlexUserIds: [],
      sortOrder: blueprint.sortOrder,
      enabled: true,
    });

    created.push(service);
  }

  return { created, skippedSlugs };
}
