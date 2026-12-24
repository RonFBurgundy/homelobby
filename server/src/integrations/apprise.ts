import {
  createAppriseClient,
  isAppriseConfigKey,
  parseAppriseTags,
  type AppriseClient,
  type AppriseTagPolicy,
} from '../services/notifications/index.js';
import { parseUrlEnv, type UrlEnvLogger } from './env.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import type { IntegrationDescriptor } from './types.js';

/**
 * Apprise is a notification delivery channel, not a request or library integration, so it has no
 * launchpad tile and no capability hooks: the channel is registered by `buildApp` from the setup
 * below, and this descriptor only declares the environment so Settings > Connections lists it.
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
    if (options.logger) options.logger.warn(fields, message);
    else console.warn(message, fields);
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
