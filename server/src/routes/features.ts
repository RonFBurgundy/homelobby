import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminFeaturesResponseSchema,
  FeatureAccessListResponseSchema,
  FeaturesResponseSchema,
  SetFeatureAccessRequestSchema,
  UpdateFeatureRequestSchema,
} from '@homelobby/shared';
import { listUsers } from '../db/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { UnknownFeatureError, type FeatureService } from '../services/features/index.js';
import type { UserDirectoryRegistry } from '../services/userDirectory/index.js';

export interface FeaturesRoutesOptions {
  readonly db: Database.Database;
  readonly features: FeatureService;
  readonly userDirectory: UserDirectoryRegistry;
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

  const listFeatureAccess = async () => {
    const directoryUsers = await opts.userDirectory.listUsers();
    const dbUsers = listUsers(opts.db);
    const dbUsersByPlexId = new Map(dbUsers.map((user) => [user.plexUserId, user]));
    const seen = new Set<string>();
    const users = [];

    for (const entry of directoryUsers) {
      if (seen.has(entry.externalId)) continue;
      seen.add(entry.externalId);
      const dbUser = dbUsersByPlexId.get(entry.externalId);
      users.push({
        plexUserId: entry.externalId,
        username: entry.username,
        email: entry.email ?? dbUser?.email ?? null,
        thumb: entry.thumb ?? dbUser?.thumb ?? null,
        role: dbUser?.role ?? null,
        signedIn: dbUser !== undefined,
        deniedFeatureIds: opts.features.getUserDeniedIds(entry.externalId),
      });
    }

    for (const dbUser of dbUsers) {
      if (seen.has(dbUser.plexUserId)) continue;
      seen.add(dbUser.plexUserId);
      users.push({
        plexUserId: dbUser.plexUserId,
        username: dbUser.username,
        email: dbUser.email,
        thumb: dbUser.thumb,
        role: dbUser.role,
        signedIn: true,
        deniedFeatureIds: opts.features.getUserDeniedIds(dbUser.plexUserId),
      });
    }

    return FeatureAccessListResponseSchema.parse({ users });
  };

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

  app.put<{ Params: { plexUserId: string } }>(
    '/api/admin/feature-access/:plexUserId',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = SetFeatureAccessRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid feature access' });
      }
      const plexUserId = request.params.plexUserId.trim();
      if (plexUserId.length === 0) {
        return reply.code(400).send({ error: 'Invalid user id' });
      }
      opts.features.setUserDeniedFeatures(plexUserId, parsed.data.deniedFeatureIds);
      request.log.info(
        {
          plexUserId,
          deniedFeatureIds: opts.features.getUserDeniedIds(plexUserId),
          adminUserId: request.authSession?.user.id,
        },
        'Feature access changed',
      );
      return listFeatureAccess();
    },
  );
}
