import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  RecentRequestItemSchema,
  RecentRequestsQuerySchema,
  RecentRequestsResponseSchema,
  type RecentRequestsResponse,
  type RequestCancelSummary,
} from '@homelobby/shared';
import { z } from 'zod';
import { isNoCacheRequest, type SwrCache } from '../lib/swrCache.js';
import { createUpstreamCaches } from '../lib/upstreamCaches.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { isVisible, type FeatureGate } from '../services/features/visibility.js';
import { MediaBackendRefusal } from '../services/mediaBackends/types.js';
import {
  buildRecentFeed,
  RequestCancelRefusal,
  type RequestSourceRegistry,
} from '../services/requests/index.js';
import type { DomainCacheInvalidator } from '../services/requests/types.js';
import { redactLogError } from '../services/requests/redact.js';
import { requireSession } from './shared.js';

/**
 * Registry-driven request routes only. Each integration's own `/api/requests/<domain>/*` routes
 * live in `integrations/<slug>/routes.ts` and are registered by that descriptor's `registerRoutes`.
 */
const RequestItemParamsSchema = z.object({
  sourceId: z.string().min(1).max(200),
  itemId: z.string().min(1).max(200),
});

export interface RequestsRoutesOptions {
  readonly db: Database.Database;
  /** Sources feeding GET /api/requests/recent. */
  readonly requestSources: RequestSourceRegistry;
  /** Switched-off features are left out of the feed at request time. */
  readonly features?: FeatureGate;
  readonly sessionSecret?: string;
  readonly recentCache?: SwrCache<RecentRequestsResponse>;
  /** Handed to a source's `onCancelled` so its domain caches are dropped too. */
  readonly upstreamCaches?: DomainCacheInvalidator;
}

export async function registerRequestsRoutes(
  app: FastifyInstance,
  opts: RequestsRoutesOptions,
): Promise<void> {
  const { requireAuth, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );
  const recentCache = opts.recentCache ?? createUpstreamCaches({ logger: app.log }).recentRequests;

  // --- Unified Recently Requested Feed ---

  app.get(
    '/api/requests/recent',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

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
      const cacheKey = `${viewer.id}:${viewer.role}:${domainFilter ?? ''}:${mediaTypeFilter ?? ''}`;
      const bypass = isNoCacheRequest(request.headers['cache-control']);
      return await recentCache.get(
        cacheKey,
        async () => {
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
        { bypass },
      );
    },
  );

  // --- One request, for its window ---

  app.get(
    '/api/requests/item/:sourceId/:itemId',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const params = RequestItemParamsSchema.safeParse(request.params);
      if (!params.success || !opts.requestSources.get(params.data.sourceId)) {
        return reply.code(400).send({ error: 'Invalid request reference' });
      }
      const { sourceId, itemId } = params.data;

      // Same builder as the feed, narrowed to one source and dug deeper so older requests resolve;
      // ownership and per-user feature denials stay identical.
      const viewer = authSession.user;
      const cacheKey = `${viewer.id}:${viewer.role}:item:${sourceId}`;
      const bypass = isNoCacheRequest(request.headers['cache-control']);
      const feed = await recentCache.get(
        cacheKey,
        async () => {
          const items = await buildRecentFeed(opts.requestSources, {
            viewer,
            isAdmin: viewer.role === 'admin',
            sourceIds: [sourceId],
            take: 200,
            ...(opts.features ? { features: opts.features } : {}),
            log: request.log,
          });
          return RecentRequestsResponseSchema.parse({ items });
        },
        { bypass },
      );
      const found = feed.items.find((item) => item.sourceId === sourceId && item.id === itemId);
      if (!found) {
        return reply.code(404).send({ error: 'Request not found' });
      }
      return RecentRequestItemSchema.parse(found);
    },
  );

  // --- Generic request cancellation (registry-driven) ---

  app.delete(
    '/api/requests/item/:sourceId/:itemId',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const params = RequestItemParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid request reference' });
      }
      const { sourceId, itemId } = params.data;
      const viewer = authSession.user;

      const source = opts.requestSources.get(sourceId);
      if (
        !source ||
        !source.isConfigured() ||
        !source.cancelRequest ||
        !isVisible(opts.features, source.featureIds, viewer)
      ) {
        return reply.code(404).send({ error: 'Request not found' });
      }

      try {
        let summary: RequestCancelSummary | void;
        try {
          summary = await source.cancelRequest({ viewer, itemId, log: request.log });
        } finally {
          // A group cancel can partly succeed before refusing, so always drop the cached data.
          recentCache.invalidate();
          if (opts.upstreamCaches) source.onCancelled?.(opts.upstreamCaches);
        }
        return { ok: true, ...summary };
      } catch (err) {
        if (err instanceof RequestCancelRefusal) {
          if (err.status >= 500) {
            request.log.warn(
              { sourceId, code: err.code, err: redactLogError(err) },
              'Failed to cancel request',
            );
          }
          return reply
            .code(err.status)
            .send({ error: err.message, code: err.code, ...err.summary });
        }
        if (err instanceof MediaBackendRefusal) {
          const status =
            err.status === 400 || err.status === 403 || err.status === 404 || err.status === 409
              ? err.status
              : 502;
          return reply.code(status).send({ error: err.message, code: err.code });
        }
        request.log.warn({ sourceId, err: redactLogError(err) }, 'Failed to cancel request');
        return reply.code(502).send({ error: 'Unable to cancel request' });
      }
    },
  );
}
