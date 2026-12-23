import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AccountSummaryResponseSchema,
  AppriseSettingsResponseSchema,
  UpdateAppriseTagsRequestSchema,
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
import type { AccountLinking } from '../services/accountLinking.js';
import { createAuthPreHandlers } from '../security/sessions.js';

import { loadAccountData, type AccountDataRegistry } from '../services/accountData/index.js';
import type { AvailabilityGate } from '../services/features/visibility.js';
import {
  createNativeQuotaContext,
  loadNativeQuotaGroups,
  type NativeQuotaRegistry,
  type QuotaService,
} from '../services/quotas/index.js';
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  resolveEmailPreference,
  type NotificationSourceDefinition,
  WebhookRequestError,
  type NotificationService,
  type WebhookService,
  type AppriseTagPolicy,
  allowedAppriseTags,
} from '../services/notifications/index.js';

export interface AccountRoutesOptions {
  readonly db: Database.Database;
  readonly accountLinking: Pick<AccountLinking, 'ensureAll'>;
  readonly quotas?: QuotaService;
  readonly nativeQuotas?: NativeQuotaRegistry;
  readonly accountData?: AccountDataRegistry;
  /** Hides account data providers whose features an admin switched off. */
  readonly features?: AvailabilityGate;
  readonly accountDataTimeoutMs?: number;
  readonly notifications?: NotificationService;
  /** Admin email default per source, so the page shows what delivery will use. */
  readonly emailDefaultFor?: (def: NotificationSourceDefinition) => boolean;
  readonly webhooks?: WebhookService;
  /** The admin's Apprise tag policy; null or absent when Apprise is not configured. */
  readonly apprise?: AppriseTagPolicy | null;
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
      const [nativeGroups, integrations] = await Promise.all([
        opts.nativeQuotas
          ? loadNativeQuotaGroups(opts.nativeQuotas, user, request.log, quotaCtx)
          : Promise.resolve([]),
        opts.accountData
          ? loadAccountData({
              registry: opts.accountData,
              user,
              quotaCtx,
              log: request.log,
              ...(opts.features ? { features: opts.features } : {}),
              ...(opts.accountDataTimeoutMs !== undefined ? { timeoutMs: opts.accountDataTimeoutMs } : {}),
            })
          : Promise.resolve({}),
      ]);
      const localSummary = opts.quotas?.summary(user, opts.features) ?? [];

      return AccountSummaryResponseSchema.parse({
        user: {
          id: user.id,
          plexId: user.plexUserId,
          username: user.username,
          email: user.email,
          thumb: user.thumb,
          role: user.role,
        },
        quotas: [
          ...nativeGroups,
          ...localSummary.map((g) => ({ ...g, source: 'local' as const })),
        ],
        integrations,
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
        sources: (service?.sources.list() ?? [])
          .filter(
            (def) =>
              !opts.features ||
              !def.featureIds ||
              opts.features.anyAvailable(def.featureIds, authSession.user),
          )
          .map((def) => ({
          source: def.source,
          label: def.label,
          emailDefault: opts.emailDefaultFor?.(def) ?? def.emailByDefault,
          emailEnabled: resolveEmailPreference(prefs, def, opts.emailDefaultFor),
          channels: Object.fromEntries(
            channels.map((c) => [c.id, c.resolvePreference?.(prefs, def) ?? false]),
          ),
        })),
      });
    },
  );

  // --- Apprise tags (the user picks from the admin's list; no addresses or URLs ever) ---

  app.get(
    '/api/account/notifications/apprise',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const policy = opts.apprise;
      if (!policy) {
        return AppriseSettingsResponseSchema.parse({ available: false, tags: [], selected: [] });
      }
      const allowed = allowedAppriseTags(policy, authSession.user.role);
      const prefs = getUserPreferences(opts.db, authSession.user.id, (details) => {
        request.log.warn(details, 'Stored user preferences were invalid; using defaults');
      });
      return AppriseSettingsResponseSchema.parse({
        available: true,
        tags: allowed.map((tag) => ({ tag, adminOnly: policy.adminTags.includes(tag) })),
        selected: prefs.appriseTags.filter((t) => allowed.includes(t)),
      });
    },
  );

  app.put(
    '/api/account/notifications/apprise',
    { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const policy = opts.apprise;
      if (!policy) {
        return reply.code(404).send({ error: 'Apprise is not set up on this server' });
      }
      const body = UpdateAppriseTagsRequestSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'Invalid tag list' });
      }
      const allowed = allowedAppriseTags(policy, authSession.user.role);
      if (!body.data.tags.every((t) => allowed.includes(t))) {
        return reply.code(400).send({ error: 'One or more tags are not available' });
      }
      const saved = updateUserPreferences(
        opts.db,
        authSession.user.id,
        { appriseTags: body.data.tags },
        (details) => {
          request.log.warn(details, 'Stored user preferences were invalid; using defaults');
        },
      );
      return AppriseSettingsResponseSchema.parse({
        available: true,
        tags: allowed.map((tag) => ({ tag, adminOnly: policy.adminTags.includes(tag) })),
        selected: saved.appriseTags,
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
