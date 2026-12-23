import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminBookRoutingResponseSchema,
  UpdateBookRoutingRequestSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import {
  InvalidBookRoutingError,
  type BookFulfilmentRegistry,
  type BookRoutingSettingsService,
} from '../services/bookFulfilment/index.js';

export interface BookRoutingRoutesOptions {
  readonly db: Database.Database;
  readonly routingSettings: BookRoutingSettingsService;
  readonly backends: BookFulfilmentRegistry;
  readonly sessionSecret?: string;
}

export async function registerBookRoutingRoutes(
  app: FastifyInstance,
  opts: BookRoutingRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );
  const view = (): unknown =>
    AdminBookRoutingResponseSchema.parse(opts.routingSettings.adminView(opts.backends));

  app.get('/api/admin/book-routing', { preHandler: [requireAuth, requireAdmin] }, async () =>
    view(),
  );

  app.put(
    '/api/admin/book-routing',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = UpdateBookRoutingRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid book routing settings' });
      }
      try {
        opts.routingSettings.update(parsed.data, opts.backends);
      } catch (err) {
        if (err instanceof InvalidBookRoutingError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
      request.log.info(
        {
          fields: Object.keys(parsed.data),
          adminUserId: request.authSession?.user.id,
        },
        'Book fulfilment routing settings changed',
      );
      return view();
    },
  );
}
