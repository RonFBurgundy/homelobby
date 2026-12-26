import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  TitleLinkResolveRequestSchema,
  TitleLinkResolveResponseSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { FeatureGate } from '../services/features/visibility.js';
import type { TitleLinkRegistry } from '../services/titleLinks/index.js';

export interface TitleLinksRoutesOptions {
  readonly db: Database.Database;
  readonly titleLinks: TitleLinkRegistry;
  readonly features?: FeatureGate;
  readonly sessionSecret?: string;
}

export async function registerTitleLinksRoutes(
  app: FastifyInstance,
  opts: TitleLinksRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  // POST only because the target batch can exceed a sane query string; it reads local data and never mutates.
  app.post(
    '/api/title-links/resolve',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const parsed = TitleLinkResolveRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid request body' });
      }
      const viewer = request.authSession?.user;
      if (!viewer) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const links = opts.titleLinks.resolveMany(parsed.data.targets, {
        db: opts.db,
        viewer,
        ...(opts.features ? { features: opts.features } : {}),
      });
      return TitleLinkResolveResponseSchema.parse({ links });
    },
  );
}
