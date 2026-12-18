import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  LibraryFormatsRequestSchema,
  LibraryFormatsResponseSchema,
  libraryFormatItemsFromRequest,
} from '@homelobby/shared';
import type { LibraryIndexService } from '../services/libraryIndex/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';

export interface LibraryIndexRoutesOptions {
  readonly db: Database.Database;
  readonly libraryIndex: LibraryIndexService;
  readonly sessionSecret?: string;
}

export async function registerLibraryIndexRoutes(
  app: FastifyInstance,
  opts: LibraryIndexRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  // POST only because the title list can exceed a sane query string; it reads, never mutates.
  app.post(
    '/api/library/formats',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const parsed = LibraryFormatsRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid request body' });
      }
      return LibraryFormatsResponseSchema.parse(opts.libraryIndex.lookup(libraryFormatItemsFromRequest(parsed.data)));
    },
  );
}
