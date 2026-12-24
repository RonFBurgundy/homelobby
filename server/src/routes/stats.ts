import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  UserStatsFooterResponseSchema,
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { PersonalStatsProvider, UserStatsService } from '../services/stats/index.js';

export interface StatsRoutesOptions {
  readonly db: Database.Database;
  /** Answers per user through the personal stats source registry (Tautulli, Jellystat, ...). */
  readonly stats: PersonalStatsProvider;
  readonly userStats: UserStatsService;
  readonly sessionSecret?: string;
}

const StatsQuerySchema = z.object({
  refresh: z.string().optional(),
});

const HistoryQuerySchema = z.object({
  start: z.coerce.number().int().min(0).max(100_000).optional().default(0),
  length: z.coerce.number().int().min(1).max(50).optional().default(25),
});

export async function registerStatsRoutes(
  app: FastifyInstance,
  opts: StatsRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/stats/me',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsedQuery = StatsQuerySchema.safeParse(request.query);
      const bypassCache = parsedQuery.success && parsedQuery.data.refresh === '1';

      try {
        const result = await opts.stats.getStatsForUser(authSession.user, { bypassCache });
        return UserStatsResponseSchema.parse(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        request.log.warn({ errMessage: message }, 'Failed to fetch watch stats');
        return reply.code(502).send({ error: 'Unable to fetch stats' });
      }
    },
  );

  app.get(
    '/api/stats/me/history',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      // Only start/length are read from the client; the upstream user is always the session user.
      const parsedQuery = HistoryQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ error: 'Invalid history paging parameters' });
      }

      try {
        const result = await opts.stats.getHistoryForUser(authSession.user, parsedQuery.data);
        return WatchHistoryResponseSchema.parse(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        request.log.warn({ errMessage: message }, 'Failed to fetch watch history');
        return reply.code(502).send({ error: 'Unable to fetch watch history' });
      }
    },
  );

  app.get(
    '/api/stats/footer',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      // No client input is read: the stats are always the session user's own.
      const stats = await opts.userStats.getStatsForUser(authSession.user);
      void reply.header('Cache-Control', 'private, no-store');
      return UserStatsFooterResponseSchema.parse({ stats });
    },
  );
}
