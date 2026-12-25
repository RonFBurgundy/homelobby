import type { FastifyInstance } from 'fastify';
import {
  AppriseSettingsResponseSchema,
  UpdateAppriseTagsRequestSchema,
  type UserRole,
} from '@homelobby/shared';
import { getUserPreferences, updateUserPreferences } from '../db/index.js';
import {
  allowedAppriseTags,
  createAppriseChannel,
  createAppriseClient,
  isAppriseConfigKey,
  parseAppriseTags,
  type AppriseClient,
  type AppriseTagPolicy,
} from '../services/notifications/index.js';
import { parseUrlEnv, type UrlEnvLogger } from './env.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import type { IntegrationDescriptor, RouteDeps } from './types.js';
import { requireSession } from '../routes/shared.js';

const SILENT_LOGGER: UrlEnvLogger = { warn: () => undefined };

function hasAppriseTags(policy: AppriseTagPolicy): boolean {
  return policy.userTags.length + policy.adminTags.length > 0;
}

async function registerAppriseRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const { requireAuth, requireCsrf } = deps.guards;
  const setup = createAppriseSetup(deps.env, { logger: SILENT_LOGGER });
  const policy: AppriseTagPolicy | null =
    setup.client.isConfigured && hasAppriseTags(setup.policy) ? setup.policy : null;

  // --- Apprise tags (the user picks from the admin's list; no addresses or URLs ever) ---

  app.get(
    '/api/account/notifications/apprise',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      if (!policy) {
        return AppriseSettingsResponseSchema.parse({ available: false, tags: [], selected: [] });
      }
      const allowed = allowedAppriseTags(policy, authSession.user.role);
      const prefs = getUserPreferences(deps.core.db, authSession.user.id, (details) => {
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
      const authSession = requireSession(request, reply);
      if (!authSession) return;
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
        deps.core.db,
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
}

/**
 * Apprise is a notification delivery channel, not a request or library integration, so it has no
 * launchpad tile. It contributes its delivery channel via `register.notificationChannels` and its
 * per-user tag picker routes via `registerRoutes`.
 */
export const appriseDescriptor: IntegrationDescriptor = {
  slug: 'apprise',
  name: 'Apprise',
  description: 'Deliver notifications to chat and push services',
  categories: ['utilities'],
  icon: 'radio',
  envKeys: ['APPRISE_URL', 'APPRISE_CONFIG_KEY'],
  optionalEnvKeys: ['APPRISE_TAGS', 'APPRISE_ADMIN_TAGS', 'APPRISE_USERNAME', 'APPRISE_PASSWORD'],
  envKinds: {
    APPRISE_URL: 'url',
    APPRISE_CONFIG_KEY: 'text',
    APPRISE_TAGS: 'text',
    APPRISE_ADMIN_TAGS: 'text',
    APPRISE_USERNAME: 'text',
    APPRISE_PASSWORD: 'secret',
  },
  capabilities: [],
  register: {
    notificationChannels: (registry, { core, env }) => {
      const fetchImpl = core.fetchFor?.('apprise');
      const setup = createAppriseSetup(env, {
        logger: core.logger,
        ...(fetchImpl ? { fetchImpl } : {}),
      });
      const hasTags = hasAppriseTags(setup.policy);
      if (setup.client.isConfigured && !hasTags) {
        core.logger.warn(
          {},
          'Apprise is configured but APPRISE_TAGS and APPRISE_ADMIN_TAGS are empty; the channel is off',
        );
        return;
      }
      if (!setup.client.isConfigured || !hasTags) {
        return;
      }
      const roleOf = (userId: number): UserRole | null =>
        core.db.prepare<[number], { role: UserRole }>('SELECT role FROM users WHERE id = ?').get(userId)?.role ??
        null;
      registry.register(
        createAppriseChannel({
          client: setup.client,
          policy: setup.policy,
          roleOf,
          appOrigin: core.config.appOrigin,
        }),
      );
    },
  },
  registerRoutes: registerAppriseRoutes,
  create: () => ({}),
};

export interface AppriseSetup {
  readonly client: AppriseClient;
  readonly policy: AppriseTagPolicy;
}

export interface AppriseSetupOptions {
  readonly logger?: UrlEnvLogger;
  readonly fetchImpl?: typeof fetch;
}

/** Reads the declared Apprise variables. The URL is SSRF-checked like every other service URL. */
export function createAppriseSetup(env: IntegrationEnv, options: AppriseSetupOptions = {}): AppriseSetup {
  const warn = (fields: Record<string, unknown>, message: string): void => {
    options.logger?.warn(fields, message);
  };
  const baseUrl = parseUrlEnv(env, 'APPRISE_URL', options.logger);
  const rawKey = env.get('APPRISE_CONFIG_KEY');
  const configKey = isAppriseConfigKey(rawKey) ? rawKey : '';
  if (rawKey !== '' && configKey === '') {
    warn({ variable: 'APPRISE_CONFIG_KEY' }, 'Ignoring invalid Apprise config key');
  }
  const invalid = (variable: string) => (count: number) =>
    warn({ variable, count }, 'Ignoring invalid Apprise tags');
  const adminTags = parseAppriseTags(env.get('APPRISE_ADMIN_TAGS'), invalid('APPRISE_ADMIN_TAGS'));
  const userTags = parseAppriseTags(env.get('APPRISE_TAGS'), invalid('APPRISE_TAGS')).filter(
    (t) => !adminTags.includes(t),
  );
  const username = env.get('APPRISE_USERNAME');
  const password = env.get('APPRISE_PASSWORD');
  const client = createAppriseClient({
    baseUrl,
    configKey,
    ...(username !== '' ? { username, password } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  return { client, policy: { userTags, adminTags } };
}
