import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AdminGeneralSettingsSchema, UpdateGeneralSettingsSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { GeneralSettingsService } from '../services/generalSettings.js';

export interface GeneralSettingsRoutesOptions {
  readonly db: Database.Database;
  readonly generalSettings: GeneralSettingsService;
  readonly sessionSecret?: string;
}

export async function registerGeneralSettingsRoutes(
  app: FastifyInstance,
  opts: GeneralSettingsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);
  const view = (): unknown => AdminGeneralSettingsSchema.parse(opts.generalSettings.adminView());

  app.get('/api/admin/general', { preHandler: [requireAuth, requireAdmin] }, async () => view());

  app.put(
    '/api/admin/general',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = UpdateGeneralSettingsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid general settings' });
      }
      opts.generalSettings.update(parsed.data);
      request.log.info(
        {
          fields: Object.keys(parsed.data),
          adminUserId: request.authSession?.user.id,
        },
        'General settings changed',
      );
      return view();
    },
  );
}
