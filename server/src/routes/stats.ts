import type Database from 'better-sqlite3';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  HistoryQuerySchema,
  StatsQuerySchema,
  UserStatsFooterResponseSchema,
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
  type AuthUser,
} from '@homelobby/shared';
import { getUserById } from '../db/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { PersonalStatsProvider, UserStatsService } from '../services/stats/index.js';
import { errorMessage, parsePositiveIntParam, requireSession } from './shared.js';

export interface StatsRoutesOptions {
  readonly db: Database.Database;
  /** Answers per user through the personal stats source registry (Tautulli, Jellystat, ...). */
  readonly stats: PersonalStatsProvider;
  readonly userStats: UserStatsService;
  readonly sessionSecret?: string;
}

function resolveTargetUser(
  db: Database.Database,
  rawId: unknown,
  reply: FastifyReply,
): AuthUser | null {
  const userId = parsePositiveIntParam(rawId);
  if (userId === null) {
    void reply.code(400).send({ error: 'Invalid user id' });
    return null;
  }
  const target = getUserById(db, userId);
  if (!target) {
    void reply.code(404).send({ error: 'User not found' });
    return null;
  }
  return target;
}

export async function registerStatsRoutes(
  app: FastifyInstance,
  opts: StatsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/stats/me',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const parsedQuery = StatsQuerySchema.safeParse(request.query);
      const bypassCache = parsedQuery.success && parsedQuery.data.refresh === '1';

      try {
        const result = await opts.stats.getStatsForUser(authSession.user, { bypassCache });
        return UserStatsResponseSchema.parse(result);
      } catch (err) {
        const message = errorMessage(err);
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
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      // Only start/length are read from the client; the upstream user is always the session user.
      const parsedQuery = HistoryQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ error: 'Invalid history paging parameters' });
      }

      try {
        const result = await opts.stats.getHistoryForUser(authSession.user, parsedQuery.data);
        return WatchHistoryResponseSchema.parse(result);
      } catch (err) {
        const message = errorMessage(err);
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
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      // No client input is read: the stats are always the session user's own.
      const stats = await opts.userStats.getStatsForUser(authSession.user);
      void reply.header('Cache-Control', 'private, no-store');
      return UserStatsFooterResponseSchema.parse({ stats });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/stats/users/:id',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const target = resolveTargetUser(opts.db, request.params.id, reply);
      if (!target) return;

      const parsedQuery = StatsQuerySchema.safeParse(request.query);
      const bypassCache = parsedQuery.success && parsedQuery.data.refresh === '1';

      try {
        const result = await opts.stats.getStatsForUser(target, { bypassCache });
        return UserStatsResponseSchema.parse(result);
      } catch (err) {
        const message = errorMessage(err);
        request.log.warn({ errMessage: message }, 'Failed to fetch watch stats');
        return reply.code(502).send({ error: 'Unable to fetch stats' });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/stats/users/:id/history',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const target = resolveTargetUser(opts.db, request.params.id, reply);
      if (!target) return;

      const parsedQuery = HistoryQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ error: 'Invalid history paging parameters' });
      }

      try {
        const result = await opts.stats.getHistoryForUser(target, parsedQuery.data);
        return WatchHistoryResponseSchema.parse(result);
      } catch (err) {
        const message = errorMessage(err);
        request.log.warn({ errMessage: message }, 'Failed to fetch watch history');
        return reply.code(502).send({ error: 'Unable to fetch watch history' });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/stats/users/:id/summary',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const target = resolveTargetUser(opts.db, request.params.id, reply);
      if (!target) return;

      const stats = await opts.userStats.getStatsForUser(target);
      void reply.header('Cache-Control', 'private, no-store');
      return UserStatsFooterResponseSchema.parse({ stats });
    },
  );
}
