import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ArtistSuggestionsResponseSchema,
  FavoriteArtistsResponseSchema,
  FavoriteArtistsUpdateSchema,
  FavoriteRatingsResponseSchema,
  TrackseerrListensResponseSchema,
  CreateTrackseerrNotificationChannelSchema,
  TestTrackseerrNotificationChannelSchema,
  TrackseerrConcertLocationSchema,
  TrackseerrNotificationChannelItemSchema,
  TrackseerrNotificationInboxResponseSchema,
  TrackseerrNotificationPrefItemSchema,
  TrackseerrPlaceSuggestionSchema,
  TrackseerrScrobbleConfigSchema,
  TrackseerrScrobbleConfigUpdateSchema,
  UpdateTrackseerrConcertLocationSchema,
} from '@homelobby/shared';
import type { MusicRequestProvider } from '../../providers/index.js';
import {
  TrackseerrAccountMissingError,
  TrackseerrAuthRequiredError,
} from '../../providers/trackseerr.js';
import {
  PublicAddressError,
  resolvePublicAddress,
  validatePublicWebhookUrl,
  type LookupAllFn,
} from '../../security/publicUrl.js';
import { handleTrackseerrError, isTrackseerrAuthError } from '../../routes/shared.js';
import { recordDismissal, TRACKSEERR_PICKS_TEMPLATE_ID } from '../../services/onboarding/index.js';
import type { RouteDeps } from '../types.js';

/**
 * Applies the personal-webhook SSRF policy to the one URL a TrackSeerr channel config
 * can carry. Returns a user-safe rejection reason, or null when the config is acceptable.
 */
async function rejectUnsafeChannelUrl(
  config: object,
  allowedHosts: readonly string[],
  lookup: LookupAllFn | undefined,
): Promise<string | null> {
  const rawUrl = 'webhook_url' in config ? config.webhook_url : undefined;
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const validation = validatePublicWebhookUrl(rawUrl, allowedHosts);
  if (!validation.ok || !validation.url) {
    return validation.reason ?? 'Invalid webhook URL';
  }
  try {
    await resolvePublicAddress(validation.url.hostname, lookup);
  } catch (err) {
    if (err instanceof PublicAddressError) {
      return err.message;
    }
    throw err;
  }
  return null;
}

const UpdateNotificationPrefsBodySchema = z.object({
  prefs: z.array(TrackseerrNotificationPrefItemSchema).max(100),
});

/**
 * TrackSeerr per-user account routes under `/api/account/trackseerr`: scrobbles, concert
 * location, and the notification inbox, prefs and channels (with the channel URL SSRF guard).
 * Registered by the TrackSeerr descriptor's `registerRoutes`; URLs, guards and payloads are
 * unchanged.
 */
export async function registerTrackseerrAccountRoutes(
  app: FastifyInstance,
  deps: RouteDeps<MusicRequestProvider>,
): Promise<void> {
  const { client: trackseerr, guards, channelPolicy } = deps;
  if (!trackseerr) {
    throw new Error('TrackSeerr account routes need the TrackSeerr client');
  }
  const { requireAuth, requireCsrf } = guards;

  // --- TrackSeerr Scrobbles ---

  app.get(
    '/api/account/trackseerr/scrobbles',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return { configured: false, requiresUserAuth: false, config: null };
      }

      try {
        const config = await trackseerr.getScrobbleConfig(authSession.user);
        return {
          configured: true,
          requiresUserAuth: false,
          config: config ? TrackseerrScrobbleConfigSchema.parse(config) : null,
        };
      } catch (err) {
        if (err instanceof TrackseerrAuthRequiredError) {
          return { configured: true, requiresUserAuth: true, config: null };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr scrobble config',
        );
      }
    },
  );

  app.put(
    '/api/account/trackseerr/scrobbles',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsed = TrackseerrScrobbleConfigUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid scrobble config payload' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }

      try {
        const updated = await trackseerr.updateScrobbleConfig(parsed.data, authSession.user);
        return TrackseerrScrobbleConfigSchema.parse(updated);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to update TrackSeerr scrobble config',
        );
      }
    },
  );

  // --- TrackSeerr Concert Location ---

  app.get(
    '/api/account/trackseerr/location',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return { configured: false, requiresUserAuth: false, location: null };
      }

      try {
        const location = await trackseerr.getConcertLocation(authSession.user);
        return {
          configured: true,
          requiresUserAuth: false,
          location: location ? TrackseerrConcertLocationSchema.parse(location) : null,
        };
      } catch (err) {
        if (err instanceof TrackseerrAuthRequiredError) {
          return { configured: true, requiresUserAuth: true, location: null };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr concert location',
        );
      }
    },
  );

  app.put(
    '/api/account/trackseerr/location',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsed = UpdateTrackseerrConcertLocationSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid concert location payload' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }

      try {
        const updated = await trackseerr.updateConcertLocation(parsed.data, authSession.user);
        return TrackseerrConcertLocationSchema.parse(updated);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to update TrackSeerr concert location',
        );
      }
    },
  );

  app.delete(
    '/api/account/trackseerr/location',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }

      try {
        return await trackseerr.deleteConcertLocation(authSession.user);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to delete TrackSeerr concert location',
        );
      }
    },
  );

  app.get<{ Querystring: { q?: string } }>(
    '/api/account/trackseerr/location/search',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      if (!trackseerr.isConfigured) {
        return { configured: false, items: [] };
      }

      try {
        const items = await trackseerr.searchConcertLocations(query, authSession.user);
        return {
          configured: true,
          items: z.array(TrackseerrPlaceSuggestionSchema).parse(items),
        };
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to search TrackSeerr concert locations',
        );
      }
    },
  );

  // --- TrackSeerr Notifications Inbox, Prefs & Channels ---

  app.get(
    '/api/account/trackseerr/notifications/inbox',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.getNotificationInbox(authSession.user);
        return TrackseerrNotificationInboxResponseSchema.parse(result);
      } catch (err) {
        if (isTrackseerrAuthError(err)) {
          return TrackseerrNotificationInboxResponseSchema.parse({
            configured: true,
            requiresUserAuth: true,
            items: [],
            total: 0,
            unread: 0,
          });
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr notification inbox',
        );
      }
    },
  );

  app.get(
    '/api/account/trackseerr/notifications/unread-count',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        return await trackseerr.getNotificationUnreadCount(authSession.user);
      } catch (err) {
        if (isTrackseerrAuthError(err)) {
          return { configured: true, requiresUserAuth: true, unread: 0 };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr notification unread count',
        );
      }
    },
  );

  app.post<{ Params: { id?: string } }>(
    '/api/account/trackseerr/notifications/inbox/:id/read',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.markNotificationRead(request.params.id ?? '', authSession.user);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to mark TrackSeerr notification as read',
        );
      }
    },
  );

  app.post(
    '/api/account/trackseerr/notifications/inbox/read-all',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.markAllNotificationsRead(authSession.user);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to mark all TrackSeerr notifications as read',
        );
      }
    },
  );

  app.delete<{ Params: { id?: string } }>(
    '/api/account/trackseerr/notifications/inbox/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.deleteNotification(request.params.id ?? '', authSession.user);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to delete TrackSeerr notification',
        );
      }
    },
  );

  app.get(
    '/api/account/trackseerr/notifications/prefs',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        return await trackseerr.getNotificationPrefs(authSession.user);
      } catch (err) {
        if (isTrackseerrAuthError(err)) {
          return { configured: true, requiresUserAuth: true, prefs: [] };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr notification prefs',
        );
      }
    },
  );

  app.put(
    '/api/account/trackseerr/notifications/prefs',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = UpdateNotificationPrefsBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid notification preferences payload' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.updateNotificationPrefs(parsed.data.prefs, authSession.user);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to update TrackSeerr notification prefs',
        );
      }
    },
  );

  app.get(
    '/api/account/trackseerr/notifications/channels',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        return await trackseerr.listNotificationChannels(authSession.user);
      } catch (err) {
        if (isTrackseerrAuthError(err)) {
          return { configured: true, requiresUserAuth: true, channels: [] };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to list TrackSeerr notification channels',
        );
      }
    },
  );

  app.post(
    '/api/account/trackseerr/notifications/channels',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = CreateTrackseerrNotificationChannelSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid notification channel payload' });
      }
      const unsafeReason = await rejectUnsafeChannelUrl(
        parsed.data.config,
        channelPolicy.allowedHosts,
        channelPolicy.lookup,
      );
      if (unsafeReason !== null) {
        return reply.code(400).send({ error: unsafeReason });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        const created = await trackseerr.createNotificationChannel(
          parsed.data,
          authSession.user,
        );
        return reply.code(201).send(TrackseerrNotificationChannelItemSchema.parse(created));
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to create TrackSeerr notification channel',
        );
      }
    },
  );

  app.delete<{ Params: { id?: string } }>(
    '/api/account/trackseerr/notifications/channels/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.deleteNotificationChannel(
          request.params.id ?? '',
          authSession.user,
        );
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to delete TrackSeerr notification channel',
        );
      }
    },
  );

  app.post(
    '/api/account/trackseerr/notifications/channels/test',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = TestTrackseerrNotificationChannelSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid notification channel test payload' });
      }
      const unsafeReason = await rejectUnsafeChannelUrl(
        parsed.data.config,
        channelPolicy.allowedHosts,
        channelPolicy.lookup,
      );
      if (unsafeReason !== null) {
        return reply.code(400).send({ error: unsafeReason });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.testNotificationChannel(parsed.data, authSession.user);
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to test TrackSeerr notification channel',
        );
      }
    },
  );

  // --- TrackSeerr Favourite Artists & For Me setup ---

  const unlinkedFavorites = {
    configured: true,
    accountLinked: false,
    artists: [],
    onboardingDone: true,
    shareRatings: false,
    ratingServers: [],
  };

  app.get(
    '/api/account/music/favorite-artists',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return FavoriteArtistsResponseSchema.parse({
          configured: false,
          accountLinked: false,
          artists: [],
          onboardingDone: true,
          shareRatings: false,
          ratingServers: [],
        });
      }
      try {
        return FavoriteArtistsResponseSchema.parse(
          await trackseerr.getFavoriteArtists(authSession.user),
        );
      } catch (err) {
        if (err instanceof TrackseerrAccountMissingError) {
          return FavoriteArtistsResponseSchema.parse(unlinkedFavorites);
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr favourite artists',
        );
      }
    },
  );

  app.put(
    '/api/account/music/favorite-artists',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = FavoriteArtistsUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid favourite artists payload',
          fields: parsed.error.flatten().fieldErrors,
        });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return FavoriteArtistsResponseSchema.parse(
          await trackseerr.putFavoriteArtists(authSession.user, parsed.data),
        );
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to update TrackSeerr favourite artists',
        );
      }
    },
  );

  app.post(
    '/api/account/music/onboarding/skip',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        const skipped = FavoriteArtistsResponseSchema.parse(
          await trackseerr.skipOnboarding(authSession.user),
        );
        recordDismissal(deps.core.db, authSession.user.id, TRACKSEERR_PICKS_TEMPLATE_ID);
        return skipped;
      } catch (err) {
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to skip TrackSeerr onboarding',
        );
      }
    },
  );

  app.get<{ Querystring: { q?: string; seed?: string | string[] } }>(
    '/api/account/music/favorite-artists/suggestions',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return { items: [] };
      }
      const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 200) : '';
      const rawSeeds = request.query.seed;
      const seeds = (Array.isArray(rawSeeds) ? rawSeeds : rawSeeds === undefined ? [] : [rawSeeds])
        .filter((v): v is string => typeof v === 'string')
        .slice(0, 10);
      try {
        const items = await trackseerr.getArtistSuggestions(authSession.user, { q, seeds });
        return ArtistSuggestionsResponseSchema.parse({ items });
      } catch (err) {
        if (err instanceof TrackseerrAccountMissingError) {
          return { items: [] };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr artist suggestions',
        );
      }
    },
  );

  app.get<{ Querystring: { limit?: unknown; offset?: unknown } }>(
    '/api/account/music/listens',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return { configured: false, items: [], hasMore: false };
      }
      const parseDigits = (raw: unknown, fallback: number): number =>
        typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : fallback;
      const limit = Math.min(50, Math.max(1, parseDigits(request.query.limit, 20)));
      const offset = parseDigits(request.query.offset, 0);
      try {
        const result = await trackseerr.listListens(authSession.user, { limit, offset });
        return TrackseerrListensResponseSchema.parse(result);
      } catch (err) {
        if (err instanceof TrackseerrAccountMissingError) {
          return { configured: true, items: [], hasMore: false };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr listens',
        );
      }
    },
  );

  app.get(
    '/api/account/music/favorite-artists/ratings',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return { items: [] };
      }
      try {
        const items = await trackseerr.getFavoriteRatings(authSession.user);
        return FavoriteRatingsResponseSchema.parse({ items });
      } catch (err) {
        if (err instanceof TrackseerrAccountMissingError) {
          return { items: [] };
        }
        return handleTrackseerrError(
          err,
          reply,
          (o, m) => request.log.warn(o, m),
          'Failed to fetch TrackSeerr favourite ratings',
        );
      }
    },
  );

}
