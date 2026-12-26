import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  MediaRequestTypeSchema,
  WatchlistMutationSchema,
  WatchlistResponseSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import {
  WatchlistItemUnsupportedError,
  WatchlistReadOnlyError,
  WatchlistRelinkRequiredError,
  type WatchlistService,
} from '../services/watchlist/index.js';
import { errorMessage, parseRequestIdParam, requireSession } from './shared.js';

export interface WatchlistRoutesOptions {
  readonly db: Database.Database;
  readonly watchlist: WatchlistService;
  readonly sessionSecret?: string;
}

export async function registerWatchlistRoutes(
  app: FastifyInstance,
  opts: WatchlistRoutesOptions,
): Promise<void> {
  const { requireAuth, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/watchlist',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      reply.header('Cache-Control', 'private, no-store');
      try {
        const response = await opts.watchlist.list(authSession.user);
        return WatchlistResponseSchema.parse(response);
      } catch (err) {
        if (err instanceof WatchlistReadOnlyError) {
          return reply.code(409).send({ error: 'Watchlist changes are disabled on this instance' });
        }
        if (err instanceof WatchlistRelinkRequiredError) {
          return reply.code(409).send({
            error: `Sign in with ${err.adapterLabel} again to change your watchlist`,
            code: 'relink_required',
          });
        }
        request.log.warn(
          { err: errorMessage(err), userId: authSession.user.id },
          'Failed to load watchlist',
        );
        return reply.code(502).send({ error: 'Unable to load your watchlist' });
      }
    },
  );

  app.post(
    '/api/watchlist',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const parsed = WatchlistMutationSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid watchlist payload' });
      }
      try {
        await opts.watchlist.add(authSession.user, parsed.data);
        return { ok: true };
      } catch (err) {
        if (err instanceof WatchlistReadOnlyError) {
          return reply.code(409).send({ error: 'Watchlist changes are disabled on this instance' });
        }
        if (err instanceof WatchlistItemUnsupportedError) {
          return reply
            .code(422)
            .send({ error: `This title can't be added to your ${err.adapterLabel} watchlist` });
        }
        request.log.warn(
          { err: errorMessage(err), userId: authSession.user.id },
          'Failed to add watchlist item',
        );
        return reply.code(502).send({ error: 'Unable to update your watchlist' });
      }
    },
  );

  app.delete<{ Params: { tmdbId: string }; Querystring: { mediaType?: unknown } }>(
    '/api/watchlist/:tmdbId',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const tmdbId = parseRequestIdParam(request.params.tmdbId);
      const mediaType = MediaRequestTypeSchema.safeParse(request.query.mediaType);
      if (tmdbId === null || !mediaType.success) {
        return reply.code(400).send({ error: 'Invalid watchlist payload' });
      }
      try {
        await opts.watchlist.remove(authSession.user, {
          tmdbId,
          mediaType: mediaType.data,
        });
        return { ok: true };
      } catch (err) {
        if (err instanceof WatchlistReadOnlyError) {
          return reply.code(409).send({ error: 'Watchlist changes are disabled on this instance' });
        }
        if (err instanceof WatchlistRelinkRequiredError) {
          return reply.code(409).send({
            error: `Sign in with ${err.adapterLabel} again to change your watchlist`,
            code: 'relink_required',
          });
        }
        request.log.warn(
          { err: errorMessage(err), userId: authSession.user.id },
          'Failed to remove watchlist item',
        );
        return reply.code(502).send({ error: 'Unable to update your watchlist' });
      }
    },
  );
}
