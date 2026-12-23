import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { SaveItemRequestSchema, SavedItemsResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import {
  InvalidCollectItemIdError,
  UnknownCollectKindError,
  type CollectService,
} from '../services/collect/index.js';

export interface SavedRoutesOptions {
  readonly db: Database.Database;
  readonly collect: CollectService;
  readonly sessionSecret?: string;
}

export async function registerSavedRoutes(
  app: FastifyInstance,
  opts: SavedRoutesOptions,
): Promise<void> {
  const { requireAuth, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/saved',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      return SavedItemsResponseSchema.parse({
        items: opts.collect.listSaved(authSession.user.id),
      });
    },
  );

  app.put(
    '/api/saved',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = SaveItemRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid saved item payload' });
      }
      try {
        opts.collect.save(authSession.user.id, parsed.data);
      } catch (err) {
        if (err instanceof UnknownCollectKindError) {
          return reply.code(400).send({ error: 'Unknown collect kind' });
        }
        if (err instanceof InvalidCollectItemIdError) {
          return reply.code(400).send({ error: 'Invalid saved item id format' });
        }
        throw err;
      }
      request.log.info(
        { kind: parsed.data.kind, itemId: parsed.data.itemId, userId: authSession.user.id },
        'Saved item',
      );
      return SavedItemsResponseSchema.parse({
        items: opts.collect.listSaved(authSession.user.id),
      });
    },
  );

  app.delete<{ Params: { kind: string; itemId: string } }>(
    '/api/saved/:kind/:itemId',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const { kind, itemId } = request.params;
      const removed = opts.collect.unsave(authSession.user.id, kind, itemId);
      if (!removed) {
        return reply.code(404).send({ error: 'Saved item not found' });
      }
      request.log.info({ kind, itemId, userId: authSession.user.id }, 'Removed saved item');
      return SavedItemsResponseSchema.parse({
        items: opts.collect.listSaved(authSession.user.id),
      });
    },
  );
}
