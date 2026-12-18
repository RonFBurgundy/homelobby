import { EnvSchema } from '../config.js';
import { validateServiceUrl } from '../security/ssrf.js';
import { declaredNames, type IntegrationEnv } from '../services/integrationEnv.js';
import { createDefaultIntegrationRegistry } from './descriptors.js';
import type { IntegrationDescriptor } from './types.js';

export {
  createIntegrationEnv,
  integrationEnvFor,
  type IntegrationEnv,
} from '../services/integrationEnv.js';

export interface UrlEnvLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * Startup check of every declared variable name. Throws for a malformed name, a name declared
 * twice (by one descriptor or two), or a name Home Lobby itself owns: a key of the core
 * `EnvSchema` that no built-in integration declares.
 */
export function validateDeclaredEnv(descriptors: readonly IntegrationDescriptor[]): void {
  const builtInDeclared = new Set(
    createDefaultIntegrationRegistry()
      .list()
      .flatMap((d) => declaredNames(d)),
  );
  const coreOwned = new Set(
    Object.keys(EnvSchema.shape).filter((key) => !builtInDeclared.has(key)),
  );
  const owner = new Map<string, string>();
  for (const descriptor of descriptors) {
    const own = new Set<string>();
    for (const name of declaredNames(descriptor)) {
      if (!ENV_NAME_PATTERN.test(name)) {
        throw new Error(
          `Integration "${descriptor.slug}" declares invalid environment variable name "${name}"`,
        );
      }
      if (own.has(name)) {
        throw new Error(`Integration "${descriptor.slug}" declares ${name} more than once`);
      }
      own.add(name);
      if (coreOwned.has(name)) {
        throw new Error(
          `Integration "${descriptor.slug}" declares ${name}, which Home Lobby itself uses`,
        );
      }
      const other = owner.get(name);
      if (other !== undefined) {
        throw new Error(`Environment variable ${name} is declared by both "${other}" and "${descriptor.slug}"`);
      }
      owner.set(name, descriptor.slug);
    }
  }
}

/**
 * A declared variable holding a service URL, checked for SSRF safety and normalised without a
 * trailing slash. Returns '' (and logs the reason, never the value) when unset or rejected.
 */
export function parseUrlEnv(env: IntegrationEnv, name: string, logger?: UrlEnvLogger): string {
  const raw = env.get(name);
  if (raw === '') return '';
  const result = validateServiceUrl(raw);
  if (!result.ok) {
    // Reasons can quote part of the value (host, scheme); keep only the category before the colon.
    const fields = { variable: name, reason: (result.reason ?? 'Invalid URL').split(':')[0] };
    if (logger) logger.warn(fields, 'Ignoring invalid service URL variable');
    else console.warn('Ignoring invalid service URL variable', fields);
    return '';
  }
  return raw.replace(/\/+$/, '');
}
