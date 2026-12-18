import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { RouteDeps } from '../../../integrations/index.js';
import { recordLocalRequest } from '../../../services/quotas/index.js';
import { PanelarrError, type PanelarrClient } from './client.js';

export const PANELARR_QUOTA_INTEGRATION = 'comics';
export const PANELARR_QUOTA_KIND = 'comic';

const SearchQuerySchema = z.object({ q: z.string().trim().min(2).max(100) });
const CreateBodySchema = z.object({
  externalId: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(200),
});

/**
 * `/api/requests/comics/*`. The feature guard owns the 403 for a switched-off feature (it reads
 * the descriptor's `routePrefixes`), so a handler only has to put `requireAuth` on every route and
 * `requireCsrf` on every mutation.
 */
export function registerPanelarrRoutes(
  app: FastifyInstance,
  { client, guards, quotas, core }: RouteDeps<PanelarrClient>,
): void {
  const { requireAuth, requireCsrf } = guards;

  app.get('/api/requests/comics/search', { preHandler: [requireAuth] }, async (request, reply) => {
    if (!client?.isConfigured) return reply.code(503).send({ error: 'Comics are not set up' });
    const query = SearchQuerySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Invalid search' });
    try {
      return { results: await client.search(query.data.q) };
    } catch (err) {
      request.log.warn({ err: err instanceof PanelarrError ? err.message : 'Unknown error' }, 'Panelarr search failed');
      return reply.code(502).send({ error: 'Unable to search comics' });
    }
  });

  app.post(
    '/api/requests/comics',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      if (!client?.isConfigured) return reply.code(503).send({ error: 'Comics are not set up' });
      const body = CreateBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid comic request' });
      const quota = quotas.check(user, PANELARR_QUOTA_INTEGRATION, PANELARR_QUOTA_KIND);
      if (!quota.ok) return reply.code(429).send({ error: quota.message });
      try {
        const created = await client.createRequest(user, body.data);
        recordLocalRequest(core.db, {
          userId: user.id,
          integration: PANELARR_QUOTA_INTEGRATION,
          kind: PANELARR_QUOTA_KIND,
        });
        return reply.code(201).send({ id: created.id });
      } catch (err) {
        request.log.warn({ err: err instanceof PanelarrError ? err.message : 'Unknown error' }, 'Panelarr request failed');
        return reply.code(502).send({ error: 'Unable to submit the comic request' });
      }
    },
  );
}
