import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { RecentRequestsQuerySchema, RecentRequestsResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { FeatureGate } from '../services/features/visibility.js';
import { buildRecentFeed, type RequestSourceRegistry } from '../services/requests/index.js';

/**
 * Registry-driven request routes only. Each integration's own `/api/requests/<domain>/*` routes
 * live in `integrations/<slug>/routes.ts` and are registered by that descriptor's `registerRoutes`.
 */
export interface RequestsRoutesOptions {
  readonly db: Database.Database;
  /** Sources feeding GET /api/requests/recent. */
  readonly requestSources: RequestSourceRegistry;
  /** Switched-off features are left out of the feed at request time. */
  readonly features?: FeatureGate;
  readonly sessionSecret?: string;
}

export async function registerRequestsRoutes(
  app: FastifyInstance,
  opts: RequestsRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );

  // --- Unified Recently Requested Feed ---

  app.get(
    '/api/requests/recent',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsedQuery = RecentRequestsQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ error: 'Invalid query parameters' });
      }
      const { domain: domainFilter, mediaType: mediaTypeFilter } = parsedQuery.data;
      const registered = opts.requestSources.list();
      if (
        (domainFilter !== undefined && !registered.some((s) => s.domain === domainFilter)) ||
        (mediaTypeFilter !== undefined &&
          !registered.some((s) => s.mediaTypes.includes(mediaTypeFilter)))
      ) {
        return reply.code(400).send({ error: 'Invalid query parameters' });
      }

      const viewer = authSession.user;
      const items = await buildRecentFeed(opts.requestSources, {
        viewer,
        isAdmin: viewer.role === 'admin',
        domain: domainFilter,
        mediaType: mediaTypeFilter,
        ...(opts.features ? { features: opts.features } : {}),
        log: request.log,
      });
      return RecentRequestsResponseSchema.parse({ items });
    },
  );
}
