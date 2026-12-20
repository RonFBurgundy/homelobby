import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminFeaturesResponseSchema,
  FeatureAccessListResponseSchema,
  FeaturesResponseSchema,
  SetFeatureAccessRequestSchema,
  UpdateFeatureRequestSchema,
} from '@homelobby/shared';
import { getUserById, listUsers } from '../db/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { UnknownFeatureError, type FeatureService } from '../services/features/index.js';

export interface FeaturesRoutesOptions {
  readonly db: Database.Database;
  readonly features: FeatureService;
  readonly sessionSecret?: string;
}

export async function registerFeaturesRoutes(
  app: FastifyInstance,
  opts: FeaturesRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );

  const listFeatureAccess = () =>
    FeatureAccessListResponseSchema.parse({
      users: listUsers(opts.db).map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        deniedFeatureIds: opts.features.getUserDeniedIds(u.id),
      })),
    });

  app.get('/api/features', { preHandler: [requireAuth] }, async (request) =>
    FeaturesResponseSchema.parse({ features: opts.features.list(request.authSession?.user) }),
  );

  app.get('/api/admin/features', { preHandler: [requireAuth, requireAdmin] }, async () =>
    AdminFeaturesResponseSchema.parse({ features: opts.features.adminList() }),
  );

  app.put<{ Params: { id: string } }>(
    '/api/admin/features/:id',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = UpdateFeatureRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid feature update' });
      }
      try {
        opts.features.setEnabled(request.params.id, parsed.data.enabled);
      } catch (err) {
        if (err instanceof UnknownFeatureError) {
          return reply.code(404).send({ error: 'Unknown feature' });
        }
        throw err;
      }
      request.log.info(
        {
          featureId: request.params.id,
          enabled: parsed.data.enabled,
          adminUserId: request.authSession?.user.id,
        },
        'Feature switch changed',
      );
      return AdminFeaturesResponseSchema.parse({ features: opts.features.adminList() });
    },
  );

  app.get('/api/admin/feature-access', { preHandler: [requireAuth, requireAdmin] }, async () =>
    listFeatureAccess(),
  );

  app.put<{ Params: { userId: string } }>(
    '/api/admin/feature-access/:userId',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = SetFeatureAccessRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid feature access' });
      }
      const userId = Number(request.params.userId);
      if (!/^\d+$/.test(request.params.userId) || !Number.isSafeInteger(userId) || userId <= 0) {
        return reply.code(400).send({ error: 'Invalid user id' });
      }
      if (!getUserById(opts.db, userId)) {
        return reply.code(404).send({ error: 'Unknown user' });
      }
      opts.features.setUserDeniedFeatures(userId, parsed.data.deniedFeatureIds);
      request.log.info(
        {
          userId,
          deniedFeatureIds: opts.features.getUserDeniedIds(userId),
          adminUserId: request.authSession?.user.id,
        },
        'Feature access changed',
      );
      return listFeatureAccess();
    },
  );
}
