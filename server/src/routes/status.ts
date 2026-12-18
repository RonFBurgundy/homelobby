import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { StatusOverviewResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { StatusEngine } from '../services/statusEngine.js';

export interface StatusRoutesOptions {
  readonly db: Database.Database;
  readonly statusEngine: StatusEngine;
  readonly sessionSecret?: string;
}

export async function registerStatusRoutes(
  app: FastifyInstance,
  opts: StatusRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );

  app.get(
    '/api/status',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      return StatusOverviewResponseSchema.parse(
        opts.statusEngine.getStatusForUser(authSession.user),
      );
    },
  );

  app.post(
    '/api/admin/status/refresh',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      await opts.statusEngine.runOnce();
      return StatusOverviewResponseSchema.parse(
        opts.statusEngine.getStatusForUser(authSession.user),
      );
    },
  );
}
