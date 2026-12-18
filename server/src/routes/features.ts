import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminFeaturesResponseSchema,
  FeaturesResponseSchema,
  UpdateFeatureRequestSchema,
} from '@homelobby/shared';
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

  app.get('/api/features', { preHandler: [requireAuth] }, async () =>
    FeaturesResponseSchema.parse({ features: opts.features.list() }),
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
}
