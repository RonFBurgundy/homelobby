import { inspect } from 'node:util';
import type { ConnectionEnvKind } from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import type { IntegrationDescriptor } from '../integrations/types.js';

/* Lives under services/ so services can use it without importing the integration registry. */
/**
 * The environment variables one integration declared, and nothing else. A name the descriptor did
 * not list in `envKeys` / `optionalEnvKeys` throws, so an integration cannot read another's
 * secret or `SESSION_SECRET`. The object holds no values: they are read on demand.
 */
export interface IntegrationEnv {
  /** Trimmed value of a declared variable, or '' when unset or blank. */
  get(name: string): string;
  /** True when a declared variable holds a non-blank value. */
  isSet(name: string): boolean;
}

export function declaredNames(descriptor: IntegrationDescriptor): readonly string[] {
  return [...descriptor.envKeys, ...(descriptor.optionalEnvKeys ?? [])];
}

const SECRET_NAME = /(_API_KEY|_TOKEN|_PASSWORD|_PASS|_SECRET)$/;

/**
 * What a declared variable holds: an explicit `envKinds` entry wins, then the name decides
 * (`*_URL` is a url; `*_API_KEY`, `*_TOKEN`, `*_PASSWORD`, `*_PASS`, `*_SECRET` are secrets),
 * everything else is plain text.
 */
export function envKindOf(descriptor: IntegrationDescriptor, name: string): ConnectionEnvKind {
  const explicit = descriptor.envKinds?.[name];
  if (explicit) return explicit;
  if (name.endsWith('_URL')) return 'url';
  if (SECRET_NAME.test(name)) return 'secret';
  return 'text';
}

export function createIntegrationEnv(
  descriptor: IntegrationDescriptor,
  config: AppConfig,
): IntegrationEnv {
  const declared = new Set(declaredNames(descriptor));
  const read = (name: string): string => {
    if (!declared.has(name)) {
      throw new Error(
        `Integration "${descriptor.slug}" did not declare environment variable ${name}`,
      );
    }
    return config.readEnv(name);
  };
  const env: IntegrationEnv = {
    get: read,
    isSet: (name) => read(name) !== '',
  };
  Object.defineProperty(env, inspect.custom, {
    value: () => `IntegrationEnv<${descriptor.slug}>`,
    enumerable: false,
  });
  Object.defineProperty(env, 'toJSON', {
    value: () => ({ slug: descriptor.slug }),
    enumerable: false,
  });
  return Object.freeze(env);
}

const envCache = new WeakMap<AppConfig, WeakMap<IntegrationDescriptor, IntegrationEnv>>();

/** One env per descriptor and config, reused by every call site. */
export function integrationEnvFor(
  descriptor: IntegrationDescriptor,
  config: AppConfig,
): IntegrationEnv {
  let perConfig = envCache.get(config);
  if (!perConfig) {
    perConfig = new WeakMap();
    envCache.set(config, perConfig);
  }
  let env = perConfig.get(descriptor);
  if (!env) {
    env = createIntegrationEnv(descriptor, config);
    perConfig.set(descriptor, env);
  }
  return env;
}

