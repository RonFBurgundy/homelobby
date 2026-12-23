import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { CollectionGapsResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { CollectionGapsService } from '../services/collectionGaps/index.js';

export interface CollectionGapsRoutesOptions {
  readonly db: Database.Database;
  readonly service: CollectionGapsService;
  readonly sessionSecret?: string;
}

/**
 * "Missing from your series". Reads come from the service cache, so a page load never starts an
 * upstream rebuild on the request path. Requesting a missing volume uses the regular
 * `POST /api/requests/books`, so quotas, attribution and fulfilment backends all apply.
 */
export async function registerCollectionGapsRoutes(
  app: FastifyInstance,
  opts: CollectionGapsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/library/series-gaps',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      return CollectionGapsResponseSchema.parse(opts.service.get(user));
    },
  );

  app.post(
    '/api/library/series-gaps/refresh',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
      config: { rateLimit: { max: 3, timeWindow: '10 minutes' } },
    },
    async (_request, reply) => {
      if (!opts.service.refresh()) {
        return reply.code(404).send({ error: 'No missing-volume source is set up' });
      }
      return reply.code(202).send({ started: true });
    },
  );
}
