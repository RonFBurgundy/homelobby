import type { FastifyInstance } from 'fastify';
import {
  SeerrDiscoverPrefsSchema,
  SeerrUserNotificationSettingsSchema,
  UpdateSeerrDiscoverPrefsSchema,
  UpdateSeerrUserNotificationSettingsSchema,
} from '@homelobby/shared';
import type { MediaRequestProvider } from '../../providers/index.js';
import type { RouteDeps } from '../types.js';

/**
 * Seerr per-user account routes under `/api/account/seerr`: notification settings and discovery
 * preferences. Registered by the Seerr descriptor's `registerRoutes`; URLs, guards and payloads
 * are unchanged.
 */
export async function registerSeerrAccountRoutes(
  app: FastifyInstance,
  deps: RouteDeps<MediaRequestProvider>,
): Promise<void> {
  const { client: seerr, guards } = deps;
  if (!seerr) {
    throw new Error('Seerr account routes need the Seerr client');
  }
  const { requireAuth, requireCsrf } = guards;

  app.put(
    '/api/account/seerr/notifications',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsed = UpdateSeerrUserNotificationSettingsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid Seerr notification settings payload' });
      }

      if (!seerr.isConfigured) {
        return reply.code(503).send({ error: 'Seerr is not configured' });
      }

      try {
        const updated = await seerr.updateUserNotifications(authSession.user, parsed.data);
        return SeerrUserNotificationSettingsSchema.parse(updated);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to update Seerr user notifications',
        );
        return reply.code(502).send({ error: 'Unable to update Seerr notification settings' });
      }
    },
  );

  app.get(
    '/api/account/seerr/discover-prefs',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!seerr.isConfigured) {
        return reply.code(503).send({ error: 'Seerr is not configured' });
      }
      try {
        const prefs = await seerr.getDiscoverPrefs(authSession.user);
        if (!prefs) {
          return reply.code(404).send({ error: 'No Seerr account for this user' });
        }
        return SeerrDiscoverPrefsSchema.parse(prefs);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to load Seerr discover prefs',
        );
        return reply.code(502).send({ error: 'Unable to load Seerr discovery settings' });
      }
    },
  );

  app.put(
    '/api/account/seerr/discover-prefs',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = UpdateSeerrDiscoverPrefsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid Seerr discovery settings payload' });
      }
      if (!seerr.isConfigured) {
        return reply.code(503).send({ error: 'Seerr is not configured' });
      }
      try {
        const updated = await seerr.updateDiscoverPrefs(authSession.user, parsed.data);
        if (!updated) {
          return reply.code(404).send({ error: 'No Seerr account for this user' });
        }
        return SeerrDiscoverPrefsSchema.parse(updated);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to update Seerr discover prefs',
        );
        return reply.code(502).send({ error: 'Unable to update Seerr discovery settings' });
      }
    },
  );
}
