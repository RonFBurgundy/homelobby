import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  ConnectionsResponseSchema,
  ConnectionTestRequestSchema,
  ConnectionTestResponseSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { ConnectionService } from '../services/connections.js';
import type { ConnectionTester } from '../services/connectionTest.js';

export interface ConnectionsRoutesOptions {
  readonly db: Database.Database;
  readonly connections: ConnectionService;
  readonly tester: ConnectionTester;
  readonly sessionSecret?: string;
}

/**
 * Integration URLs and keys stay in environment variables; nothing here writes them. The test
 * endpoint uses typed values once and discards them.
 */
export async function registerConnectionsRoutes(
  app: FastifyInstance,
  opts: ConnectionsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get('/api/admin/connections', { preHandler: [requireAuth, requireAdmin] }, async () =>
    ConnectionsResponseSchema.parse({ connections: await opts.connections.list() }),
  );

  app.post<{ Params: { slug: string } }>(
    '/api/admin/connections/:slug/test',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const body = ConnectionTestRequestSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'Invalid connection test request' });
      }
      const outcome = opts.tester.test(request.params.slug, body.data.values);
      if (outcome === null) {
        return reply.code(404).send({ error: 'Integration not found' });
      }
      return ConnectionTestResponseSchema.parse(await outcome);
    },
  );
}
