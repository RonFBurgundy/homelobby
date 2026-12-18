import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AdminQuotasResponseSchema, UpdateQuotaRequestSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { AvailabilityGate } from '../services/features/visibility.js';
import { UnknownQuotaError, type QuotaSettingsService } from '../services/quotas/index.js';

export interface QuotaSettingsRoutesOptions {
  readonly db: Database.Database;
  readonly quotaSettings: QuotaSettingsService;
  readonly features: AvailabilityGate;
  readonly sessionSecret?: string;
}

export async function registerQuotaSettingsRoutes(
  app: FastifyInstance,
  opts: QuotaSettingsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );
  const list = (): unknown =>
    AdminQuotasResponseSchema.parse({ integrations: opts.quotaSettings.adminList(opts.features) });

  app.get('/api/admin/quotas', { preHandler: [requireAuth, requireAdmin] }, async () => list());

  app.put<{ Params: { integration: string } }>(
    '/api/admin/quotas/:integration',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = UpdateQuotaRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid quota update' });
      }
      try {
        opts.quotaSettings.update(request.params.integration, parsed.data);
      } catch (err) {
        if (err instanceof UnknownQuotaError) {
          return reply.code(404).send({ error: 'Unknown quota' });
        }
        throw err;
      }
      request.log.info(
        {
          integration: request.params.integration,
          patch: parsed.data,
          adminUserId: request.authSession?.user.id,
        },
        'Quota settings changed',
      );
      return list();
    },
  );
}
