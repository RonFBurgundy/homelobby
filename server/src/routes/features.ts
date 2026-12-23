import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminFeaturesResponseSchema,
  FeatureAccessListResponseSchema,
  FeaturesResponseSchema,
  SetFeatureAccessRequestSchema,
  UpdateFeatureRequestSchema,
} from '@homelobby/shared';
import { listUsers, parseSubject } from '../db/index.js';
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
    const dbUsersBySubject = new Map(
      dbUsers.flatMap((user) => (user.subject === null ? [] : [[user.subject, user] as const])),
    );
    const seen = new Set<string>();
    const users = [];

    for (const entry of directoryUsers) {
      const subject = `${entry.source}:${entry.externalId}`;
      const parsedSubject = parseSubject(subject);
      if (parsedSubject === null) {
        continue;
      }
      if (seen.has(subject)) continue;
      seen.add(subject);
      const dbUser = dbUsersBySubject.get(subject);
      users.push({
        subject,
        provider: parsedSubject.provider,
        username: entry.username,
        email: entry.email ?? dbUser?.email ?? null,
        thumb: entry.thumb ?? dbUser?.thumb ?? null,
        role: dbUser?.role ?? null,
        signedIn: dbUser !== undefined,
        deniedFeatureIds: opts.features.getUserDeniedIds(subject),
      });
    }

    for (const dbUser of dbUsers) {
      // Users without an identity subject cannot carry per-user denials, so they are not listed.
      if (dbUser.subject === null) continue;
      if (seen.has(dbUser.subject)) continue;
      const parsedSubject = parseSubject(dbUser.subject);
      if (parsedSubject === null) continue;
      seen.add(dbUser.subject);
      users.push({
        subject: dbUser.subject,
        provider: parsedSubject.provider,
        username: dbUser.username,
        email: dbUser.email,
        thumb: dbUser.thumb,
        role: dbUser.role,
        signedIn: true,
        deniedFeatureIds: opts.features.getUserDeniedIds(dbUser.subject),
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

  app.put<{ Params: { subject: string } }>(
    '/api/admin/feature-access/:subject',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = SetFeatureAccessRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid feature access' });
      }
      const subject = request.params.subject.trim();
      if (parseSubject(subject) === null) {
        return reply.code(400).send({ error: 'Invalid user subject' });
      }
      opts.features.setUserDeniedFeatures(subject, parsed.data.deniedFeatureIds);
      request.log.info(
        {
          subject,
          deniedFeatureIds: opts.features.getUserDeniedIds(subject),
          adminUserId: request.authSession?.user.id,
        },
        'Feature access changed',
      );
      return listFeatureAccess();
    },
  );
}
