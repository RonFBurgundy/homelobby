import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { RecommendationsResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { RecommendationsService } from '../services/recommendations/index.js';

export interface RecommendationsRoutesOptions {
  readonly db: Database.Database;
  readonly recommendations: RecommendationsService;
  readonly sessionSecret?: string;
}

export async function registerRecommendationsRoutes(
  app: FastifyInstance,
  opts: RecommendationsRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get('/api/discover/recommendations', { preHandler: [requireAuth] }, async (request, reply) => {
    const authSession = request.authSession;
    if (!authSession) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    // No client input is read: recommendations are always the session user's own.
    const result = await opts.recommendations.getForUser(authSession.user);
    void reply.header('Cache-Control', 'private, no-store');
    return RecommendationsResponseSchema.parse(result);
  });
}
