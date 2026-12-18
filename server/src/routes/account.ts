import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AccountSummaryResponseSchema,
  CreateUserWebhookRequestSchema,
  MAX_WEBHOOKS_PER_USER,
  UserWebhookTestResponseSchema,
  UserWebhooksResponseSchema,
  UserWebhookItemSchema,
  DiscoverLayoutResponseSchema,
  LocalNotificationInboxQuerySchema,
  LocalNotificationInboxResponseSchema,
  LocalNotificationReadResponseSchema,
  LocalNotificationSourcesResponseSchema,
  LocalNotificationUnreadCountResponseSchema,
  UpdateDiscoverLayoutRequestSchema,
  UpdateUserPreferencesRequestSchema,
  UserPreferencesSchema,
} from '@homelobby/shared';
import {
  getUserDiscoverLayout,
  getUserPreferences,
  setUserDiscoverLayout,
  updateUserPreferences,
} from '../db/index.js';
import type { MediaRequestProvider, MusicRequestProvider } from '../providers/index.js';
import {
  TrackseerrAccountMissingError,
  TrackseerrAuthRequiredError,
} from '../providers/trackseerr.js';
import type { AccountLinking } from '../services/accountLinking.js';
import { createAuthPreHandlers } from '../security/sessions.js';

import {
  createNativeQuotaContext,
  loadNativeQuotaGroups,
  SEERR_QUOTA_KEY,
  TRACKSEERR_ACCOUNT_KEY,
  type NativeQuotaRegistry,
  type QuotaService,
} from '../services/quotas/index.js';
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  resolveEmailPreference,
  WebhookRequestError,
  type NotificationService,
  type WebhookService,
} from '../services/notifications/index.js';

export interface AccountRoutesOptions {
  readonly db: Database.Database;
  readonly seerr: MediaRequestProvider;
  readonly trackseerr: MusicRequestProvider;
  readonly accountLinking: Pick<AccountLinking, 'ensureAll'>;
  readonly quotas?: QuotaService;
  readonly nativeQuotas?: NativeQuotaRegistry;
  readonly notifications?: NotificationService;
  readonly webhooks?: WebhookService;
  readonly sessionSecret?: string;
}

export async function registerAccountRoutes(
  app: FastifyInstance,
  opts: AccountRoutesOptions,
): Promise<void> {
  const { requireAuth, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/account/summary',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const { user } = authSession;

      try {
        await opts.accountLinking.ensureAll(user);
      } catch (linkError) {
        request.log.warn(
          { err: linkError instanceof Error ? linkError.message : 'Unknown error' },
          'Account linking failed during summary',
        );
      }

      const quotaCtx = createNativeQuotaContext();
      const nativeGroupsPromise = opts.nativeQuotas
        ? loadNativeQuotaGroups(opts.nativeQuotas, user, request.log, quotaCtx)
        : Promise.resolve([]);

      const [seerrResult, scrobbleResult, locationResult, accountResult] = await Promise.allSettled([
        opts.seerr.isConfigured
          ? quotaCtx.once(SEERR_QUOTA_KEY, () => opts.seerr.getUserQuotaAndNotifications(user))
          : Promise.resolve({ quota: null, notifications: null }),
        opts.trackseerr.isConfigured
          ? opts.trackseerr.getScrobbleConfig(user)
          : Promise.resolve(null),
        opts.trackseerr.isConfigured
          ? opts.trackseerr.getConcertLocation(user)
          : Promise.resolve(null),
        opts.trackseerr.isConfigured
          ? quotaCtx.once(TRACKSEERR_ACCOUNT_KEY, () => opts.trackseerr.getAccount(user))
          : Promise.resolve({ quota: null, autoApprove: null }),
      ]);
      const nativeGroups = await nativeGroupsPromise;
      const localSummary = opts.quotas?.summary(user) ?? [];

      const seerrData =
        seerrResult.status === 'fulfilled'
          ? seerrResult.value
          : { quota: null, notifications: null };

      const trackseerrResults = [scrobbleResult, locationResult, accountResult];
      const accountMissing = trackseerrResults.some(
        (r) => r.status === 'rejected' && r.reason instanceof TrackseerrAccountMissingError,
      );
      const trackseerrRequiresAuth = trackseerrResults.some(
        (r) =>
          r.status === 'rejected' &&
          r.reason instanceof TrackseerrAuthRequiredError &&
          !(r.reason instanceof TrackseerrAccountMissingError),
      );
      const accountData =
        accountResult.status === 'fulfilled'
          ? accountResult.value
          : { quota: null, autoApprove: null };

      const scrobbles = scrobbleResult.status === 'fulfilled' ? scrobbleResult.value : null;
      const location = locationResult.status === 'fulfilled' ? locationResult.value : null;

      return AccountSummaryResponseSchema.parse({
        user: {
          id: user.id,
          plexId: user.plexUserId,
          username: user.username,
          email: user.email,
          thumb: user.thumb,
          role: user.role,
        },
        seerr: {
          configured: opts.seerr.isConfigured,
          quota: seerrData.quota,
          notifications: seerrData.notifications,
        },
        trackseerr: {
          configured: opts.trackseerr.isConfigured,
          requiresUserAuth: trackseerrRequiresAuth,
          accountLinked: opts.trackseerr.isConfigured && !accountMissing,
          quota: accountData.quota,
          autoApprove: accountData.autoApprove,
          username: opts.trackseerr.isConfigured ? user.username : null,
          role: opts.trackseerr.isConfigured ? user.role : null,
          scrobbles,
          location,
        },
        localQuotas: localSummary,
        quotas: [
          ...nativeGroups,
          ...localSummary.map((g) => ({ ...g, source: 'local' as const })),
        ],
      });
    },
  );

  // --- Unified Discover Layout Preferences ---

  app.get(
    '/api/account/discover-layout',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const rows = getUserDiscoverLayout(opts.db, authSession.user.id);
      return DiscoverLayoutResponseSchema.parse({ rows });
    },
  );

  app.put(
    '/api/account/discover-layout',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = UpdateDiscoverLayoutRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid discover layout payload' });
      }
      const rows = setUserDiscoverLayout(opts.db, authSession.user.id, parsed.data.rows);
      return DiscoverLayoutResponseSchema.parse({ rows });
    },
  );

  // --- Per-user preferences (density, hidden services) ---

  app.get(
    '/api/account/preferences',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const prefs = getUserPreferences(opts.db, authSession.user.id, (details) => {
        request.log.warn(details, 'Stored user preferences were invalid; using defaults');
      });
      return UserPreferencesSchema.parse(prefs);
    },
  );

  app.put(
    '/api/account/preferences',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = UpdateUserPreferencesRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid preferences payload' });
      }
      const prefs = updateUserPreferences(opts.db, authSession.user.id, parsed.data, (details) => {
        request.log.warn(details, 'Stored user preferences were invalid; using defaults');
      });
      return UserPreferencesSchema.parse(prefs);
    },
  );

  // --- Home Lobby-owned notifications (integrations without native notifications) ---

  app.get(
    '/api/account/notifications/inbox',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const query = LocalNotificationInboxQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ error: 'Invalid query parameters' });
      }
      const userId = authSession.user.id;
      const page = listNotifications(opts.db, userId, query.data);
      const labelFor = (source: string): string =>
        opts.notifications?.sources.get(source)?.label ?? source;
      return LocalNotificationInboxResponseSchema.parse({
        items: page.items.map((n) => ({
          id: n.id,
          source: n.source,
          sourceLabel: labelFor(n.source),
          kind: n.kind,
          title: n.title,
          body: n.body,
          link: n.link,
          createdAt: n.createdAt,
          readAt: n.readAt,
        })),
        unread: countUnreadNotifications(opts.db, userId),
        hasMore: page.hasMore,
      });
    },
  );

  app.get(
    '/api/account/notifications/unread-count',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      return LocalNotificationUnreadCountResponseSchema.parse({
        unread: countUnreadNotifications(opts.db, authSession.user.id),
      });
    },
  );

  app.post<{ Params: { id?: string } }>(
    '/api/account/notifications/inbox/:id/read',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const raw = request.params.id ?? '';
      const id = /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
      if (id <= 0 || !markNotificationRead(opts.db, authSession.user.id, id)) {
        return reply.code(404).send({ error: 'Notification not found' });
      }
      return LocalNotificationReadResponseSchema.parse({ updated: 1 });
    },
  );

  app.post(
    '/api/account/notifications/inbox/read-all',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      return LocalNotificationReadResponseSchema.parse({
        updated: markAllNotificationsRead(opts.db, authSession.user.id),
      });
    },
  );

  app.get(
    '/api/account/notifications/sources',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const prefs = getUserPreferences(opts.db, authSession.user.id, (details) => {
        request.log.warn(details, 'Stored user preferences were invalid; using defaults');
      });
      const service = opts.notifications;
      const channels = (service?.channels ?? []).filter(
        (c) => c.label !== undefined && c.preferenceKey !== undefined,
      );
      return LocalNotificationSourcesResponseSchema.parse({
        emailAvailable: service?.channels.some((c) => c.id === 'email' && c.isAvailable()) ?? false,
        webhookAvailable:
          service?.channels.some((c) => c.id === 'webhook' && c.isAvailable()) ?? false,
        channels: channels.map((c) => ({
          id: c.id,
          label: c.label,
          available: c.isAvailable(),
          prefKey: c.preferenceKey,
        })),
        sources: (service?.sources.list() ?? []).map((def) => ({
          source: def.source,
          label: def.label,
          emailDefault: def.emailByDefault,
          emailEnabled: resolveEmailPreference(prefs, def),
          channels: Object.fromEntries(
            channels.map((c) => [c.id, c.resolvePreference?.(prefs, def) ?? false]),
          ),
        })),
      });
    },
  );

  // --- Personal webhooks (user-scoped; URL is a secret and is never returned) ---

  const webhookMutationLimit = { rateLimit: { max: 20, timeWindow: '1 minute' } };
  const WEBHOOK_TEST_LIMIT = 3;
  const WEBHOOK_TEST_WINDOW_MS = 60_000;
  const webhookTestHits = new Map<number, number[]>();

  function takeWebhookTestSlot(userId: number): boolean {
    const nowMs = Date.now();
    const recent = (webhookTestHits.get(userId) ?? []).filter(
      (t) => nowMs - t < WEBHOOK_TEST_WINDOW_MS,
    );
    if (recent.length >= WEBHOOK_TEST_LIMIT) {
      webhookTestHits.set(userId, recent);
      return false;
    }
    recent.push(nowMs);
    webhookTestHits.set(userId, recent);
    return true;
  }

  app.get(
    '/api/account/notifications/webhooks',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const service = opts.webhooks;
      return UserWebhooksResponseSchema.parse({
        available: service?.enabled ?? false,
        max: MAX_WEBHOOKS_PER_USER,
        allowedHosts: service?.allowedHosts ?? [],
        webhooks: service?.list(authSession.user.id) ?? [],
      });
    },
  );

  app.post(
    '/api/account/notifications/webhooks',
    { preHandler: [requireAuth, requireCsrf], config: webhookMutationLimit },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const service = opts.webhooks;
      if (!service?.enabled) {
        return reply.code(403).send({ error: 'Personal webhooks are turned off on this server' });
      }
      const body = CreateUserWebhookRequestSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'Enter a label, a format and a webhook URL' });
      }
      try {
        const item = await service.create(authSession.user.id, body.data);
        return reply.code(201).send(UserWebhookItemSchema.parse(item));
      } catch (err) {
        if (err instanceof WebhookRequestError) {
          return reply.code(err.httpStatus).send({ error: err.message });
        }
        // The error may be a database failure; never echo it, and never log the URL.
        request.log.error(
          { userId: authSession.user.id, err: err instanceof Error ? err.name : 'unknown' },
          'Failed to save personal webhook',
        );
        return reply.code(500).send({ error: 'Unable to save the webhook' });
      }
    },
  );

  function parseWebhookId(raw: string | undefined): number {
    return /^\d{1,15}$/.test(raw ?? '') ? Number(raw) : 0;
  }

  app.delete<{ Params: { id?: string } }>(
    '/api/account/notifications/webhooks/:id',
    { preHandler: [requireAuth, requireCsrf], config: webhookMutationLimit },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const id = parseWebhookId(request.params.id);
      if (id <= 0 || !opts.webhooks?.remove(authSession.user.id, id)) {
        return reply.code(404).send({ error: 'Webhook not found' });
      }
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id?: string } }>(
    '/api/account/notifications/webhooks/:id/test',
    { preHandler: [requireAuth, requireCsrf], config: webhookMutationLimit },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const id = parseWebhookId(request.params.id);
      const service = opts.webhooks;
      if (id <= 0 || !service) {
        return reply.code(404).send({ error: 'Webhook not found' });
      }
      if (!service.enabled) {
        return reply.code(403).send({ error: 'Personal webhooks are turned off on this server' });
      }
      if (!takeWebhookTestSlot(authSession.user.id)) {
        return reply.code(429).send({ error: 'Too many tests. Try again in a minute.' });
      }
      const result = await service.test(authSession.user.id, id);
      if (!result) {
        return reply.code(404).send({ error: 'Webhook not found' });
      }
      return UserWebhookTestResponseSchema.parse(result);
    },
  );
}
