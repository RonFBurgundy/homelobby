import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { FeaturesResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { FeatureService } from '../services/features/index.js';

export interface FeaturesRoutesOptions {
  readonly db: Database.Database;
  readonly features: FeatureService;
  readonly sessionSecret?: string;
}

export async function registerFeaturesRoutes(
  app: FastifyInstance,
  opts: FeaturesRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get('/api/features', { preHandler: [requireAuth] }, async () =>
    FeaturesResponseSchema.parse({ features: opts.features.list() }),
  );
}
