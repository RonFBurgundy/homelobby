import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { ConnectionsResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { ConnectionService } from '../services/connections.js';

export interface ConnectionsRoutesOptions {
  readonly db: Database.Database;
  readonly connections: ConnectionService;
  readonly sessionSecret?: string;
}

/** Read-only. Integration URLs and keys stay in environment variables; nothing here writes them. */
export async function registerConnectionsRoutes(
  app: FastifyInstance,
  opts: ConnectionsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get('/api/admin/connections', { preHandler: [requireAuth, requireAdmin] }, async () =>
    ConnectionsResponseSchema.parse({ connections: await opts.connections.list() }),
  );
}
