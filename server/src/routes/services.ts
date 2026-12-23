import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminServiceItemSchema,
  appLinkOwnHost,
  validateAppLinkUrl,
  AdminServicesListResponseSchema,
  CreateServiceRequestSchema,
  EnvServiceSyncResponseSchema,
  ServicesListResponseSchema,
  UpdateServiceRequestSchema,
  type ServiceAppLink,
  type ServiceExtraLink,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import {
  createService,
  deleteService,
  DuplicateServiceSlugError,
  getAdminServiceById,
  listAllAdminServices,
  listVisibleServicesForUser,
  updateService,
} from '../db/services.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { validateServiceUrl } from '../security/ssrf.js';
import type { IntegrationRegistry } from '../integrations/registry.js';
import { syncServicesFromEnv } from '../services/envServiceSync.js';

export interface ServiceRoutesOptions {
  readonly db: Database.Database;
  readonly config?: AppConfig;
  readonly sessionSecret?: string;
  /** Lets "sync from environment" seed cards for integrations beyond the built-in ones. */
  readonly integrations?: IntegrationRegistry;
}

function parseIdParam(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

function validateServiceUrls(
  launchUrl?: string,
  healthProbeUrl?: string | null,
  extraLinks?: readonly ServiceExtraLink[],
  appLinks?: readonly ServiceAppLink[],
  ownLaunchUrl?: string,
): string | null {
  if (launchUrl !== undefined) {
    const result = validateServiceUrl(launchUrl);
    if (!result.ok) {
      return result.reason ?? 'Invalid launch URL';
    }
  }
  if (healthProbeUrl !== undefined && healthProbeUrl !== null) {
    const result = validateServiceUrl(healthProbeUrl);
    if (!result.ok) {
      return result.reason ?? 'Invalid health probe URL';
    }
  }
  if (extraLinks !== undefined) {
    for (const link of extraLinks) {
      const result = validateServiceUrl(link.url);
      if (!result.ok) {
        return result.reason ?? `Invalid extra link URL for "${link.label}"`;
      }
    }
  }
  if (appLinks !== undefined) {
    const ownHost = appLinkOwnHost(ownLaunchUrl);
    for (const link of appLinks) {
      const result = validateAppLinkUrl(link.url, ownHost);
      if (!result.ok) {
        return `Invalid app link "${link.label}": ${result.reason ?? 'rejected'}`;
      }
      if (link.url.toLowerCase().startsWith('https:')) {
        const ssrf = validateServiceUrl(link.url);
        if (!ssrf.ok) {
          return `Invalid app link "${link.label}": ${ssrf.reason ?? 'rejected'}`;
        }
      }
    }
  }
  return null;
}

export async function registerServiceRoutes(
  app: FastifyInstance,
  opts: ServiceRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );

  app.get(
    '/api/services',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      return ServicesListResponseSchema.parse({
        services: listVisibleServicesForUser(opts.db, authSession.user),
      });
    },
  );

  app.get(
    '/api/admin/services',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async () => {
      return AdminServicesListResponseSchema.parse({
        services: listAllAdminServices(opts.db),
      });
    },
  );

  app.post(
    '/api/admin/services',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const parsed = CreateServiceRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid service payload' });
      }

      const urlError = validateServiceUrls(
        parsed.data.launchUrl,
        parsed.data.healthProbeUrl,
        parsed.data.extraLinks,
        parsed.data.appLinks,
        parsed.data.launchUrl,
      );
      if (urlError !== null) {
        return reply.code(400).send({ error: urlError });
      }

      try {
        const created = createService(opts.db, parsed.data);
        return reply.code(201).send({
          service: AdminServiceItemSchema.parse(created),
        });
      } catch (err) {
        if (err instanceof DuplicateServiceSlugError) {
          return reply.code(409).send({ error: 'A service with this slug already exists' });
        }
        throw err;
      }
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/admin/services/:id',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const id = parseIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid service ID' });
      }

      const parsed = UpdateServiceRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid service update payload' });
      }

      const urlError = validateServiceUrls(
        parsed.data.launchUrl,
        parsed.data.healthProbeUrl,
        parsed.data.extraLinks,
        parsed.data.appLinks,
        parsed.data.launchUrl ?? getAdminServiceById(opts.db, id)?.launchUrl,
      );
      if (urlError !== null) {
        return reply.code(400).send({ error: urlError });
      }

      try {
        const updated = updateService(opts.db, id, parsed.data);
        if (!updated) {
          return reply.code(404).send({ error: 'Service not found' });
        }
        return reply.code(200).send({
          service: AdminServiceItemSchema.parse(updated),
        });
      } catch (err) {
        if (err instanceof DuplicateServiceSlugError) {
          return reply.code(409).send({ error: 'A service with this slug already exists' });
        }
        throw err;
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/services/:id',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const id = parseIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid service ID' });
      }

      const deleted = deleteService(opts.db, id);
      if (!deleted) {
        return reply.code(404).send({ error: 'Service not found' });
      }

      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    '/api/admin/services/sync-env',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (_request, reply) => {
      if (!opts.config) {
        return reply.code(200).send(
          EnvServiceSyncResponseSchema.parse({
            created: [],
            skippedSlugs: [],
          }),
        );
      }
      const result = syncServicesFromEnv(opts.db, opts.config, opts.integrations);
      return reply.code(200).send(EnvServiceSyncResponseSchema.parse(result));
    },
  );
}
