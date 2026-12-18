import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AdminNotificationDefaultsSchema, UpdateNotificationDefaultSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { AvailabilityGate } from '../services/features/visibility.js';
import {
  UnknownNotificationSourceError,
  type NotificationDefaults,
} from '../services/notifications/index.js';

export interface NotificationDefaultsRoutesOptions {
  readonly db: Database.Database;
  readonly defaults: NotificationDefaults;
  readonly features: AvailabilityGate;
  /** Whether the mailer can send at all. Read per request. */
  readonly emailConfigured: () => boolean;
  readonly sessionSecret?: string;
}

export async function registerNotificationDefaultsRoutes(
  app: FastifyInstance,
  opts: NotificationDefaultsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );
  const list = (): unknown =>
    AdminNotificationDefaultsSchema.parse({
      emailConfigured: opts.emailConfigured(),
      sources: opts.defaults.adminList(opts.features),
    });

  app.get('/api/admin/notifications/defaults', { preHandler: [requireAuth, requireAdmin] }, async () =>
    list(),
  );

  app.put<{ Params: { source: string } }>(
    '/api/admin/notifications/defaults/:source',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = UpdateNotificationDefaultSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid notification default' });
      }
      try {
        opts.defaults.setEmailDefault(request.params.source, parsed.data.email);
      } catch (err) {
        if (err instanceof UnknownNotificationSourceError) {
          return reply.code(404).send({ error: 'Unknown notification source' });
        }
        throw err;
      }
      request.log.info(
        {
          source: request.params.source,
          email: parsed.data.email,
          adminUserId: request.authSession?.user.id,
        },
        'Notification default changed',
      );
      return list();
    },
  );
}
