import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  ActivityFeedResponseSchema,
  ActivityQuerySchema,
  AdminActivityUsersResponseSchema,
  SetupOverviewResponseSchema,
  UserSetupResponseSchema,
} from '@homelobby/shared';
import { getUserById, listUsers, listUsersForActivity } from '../db/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { ActivityService } from '../services/activity/index.js';
import type { SetupService } from '../services/setup/index.js';
import { errorMessage, requireSession } from './shared.js';

export interface ActivityRoutesOptions {
  readonly db: Database.Database;
  readonly activity: ActivityService;
  readonly setup: SetupService;
  readonly sessionSecret?: string;
}

function parseOptionalPositiveInt(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/** Registers personal and admin activity feed routes under `/api/activity/*` and `/api/admin/activity/*`. */
export async function registerActivityRoutes(
  app: FastifyInstance,
  opts: ActivityRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/activity/me',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const parsedQuery = ActivityQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ error: 'Invalid activity query parameters' });
      }

      // Never trust client-supplied userId on non-admin routes; always scope to the session user.
      const { limit, kinds, services } = parsedQuery.data;

      try {
        const result = await opts.activity.getFeed(authSession.user, { limit, kinds, services });
        void reply.header('Cache-Control', 'private, no-store');
        return ActivityFeedResponseSchema.parse(result);
      } catch (err) {
        request.log.warn({ errMessage: errorMessage(err) }, 'Failed to load activity');
        return reply.code(502).send({ error: 'Unable to load activity' });
      }
    },
  );

  app.get(
    '/api/admin/activity',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const parsedQuery = ActivityQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ error: 'Invalid activity query parameters' });
      }

      const { limit, kinds, services, userId } = parsedQuery.data;
      const target = userId !== undefined ? getUserById(opts.db, userId) : null;
      if (userId !== undefined && !target) {
        return reply.code(404).send({ error: 'User not found' });
      }

      request.log.info(
        { actorUserId: authSession.user.id, targetUserId: userId ?? null },
        'Admin viewed activity',
      );

      try {
        const query = { limit, kinds, services };
        const result = target
          ? await opts.activity.getFeed(target, query)
          : await opts.activity.getServerFeed(listUsers(opts.db), query);
        void reply.header('Cache-Control', 'private, no-store');
        return ActivityFeedResponseSchema.parse(result);
      } catch (err) {
        request.log.warn({ errMessage: errorMessage(err) }, 'Failed to load activity');
        return reply.code(502).send({ error: 'Unable to load activity' });
      }
    },
  );

  app.get(
    '/api/admin/activity/users',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      void reply.header('Cache-Control', 'private, no-store');
      return AdminActivityUsersResponseSchema.parse({ users: listUsersForActivity(opts.db) });
    },
  );

  app.get(
    '/api/activity/me/setup',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      try {
        const result = await opts.setup.forUser(authSession.user);
        void reply.header('Cache-Control', 'private, no-store');
        return UserSetupResponseSchema.parse(result);
      } catch (err) {
        request.log.warn({ errMessage: errorMessage(err) }, 'Failed to load setup status');
        return reply.code(502).send({ error: 'Unable to load setup status' });
      }
    },
  );

  app.get(
    '/api/admin/activity/setup',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const query = request.query as { readonly userId?: unknown } | undefined;
      const userId = parseOptionalPositiveInt(query?.userId);
      if (userId === null) {
        return reply.code(400).send({ error: 'Invalid userId query parameter' });
      }

      const target = userId !== undefined ? getUserById(opts.db, userId) : null;
      if (userId !== undefined && !target) {
        return reply.code(404).send({ error: 'User not found' });
      }

      request.log.info(
        { actorUserId: authSession.user.id, targetUserId: userId ?? null },
        'Admin viewed setup status',
      );

      try {
        if (target) {
          const result = await opts.setup.forUser(target);
          void reply.header('Cache-Control', 'private, no-store');
          return UserSetupResponseSchema.parse(result);
        }
        const result = await opts.setup.overview(listUsers(opts.db));
        void reply.header('Cache-Control', 'private, no-store');
        return SetupOverviewResponseSchema.parse(result);
      } catch (err) {
        request.log.warn({ errMessage: errorMessage(err) }, 'Failed to load setup status');
        return reply.code(502).send({ error: 'Unable to load setup status' });
      }
    },
  );
}
