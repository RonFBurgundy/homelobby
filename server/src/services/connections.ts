import type { ConnectionDetail, ConnectionEnvVar, ConnectionItem, ConnectionState } from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import type { BookLibraryProvider } from '../providers/types.js';
import { envKindOf, integrationEnvFor } from './integrationEnv.js';
import { probeUrl } from './probe.js';

/** Results are reused for this long so repeated calls cannot be used to hammer upstream services. */
export const CONNECTION_CACHE_TTL_MS = 30_000;

export const CALIBRE_THUMBNAIL_ADVISORY =
  'Cover thumbnails are off in Calibre-Web. Turn on thumbnail generation (Admin › Scheduled tasks) so book pages load faster.';

export interface ConnectionService {
  list(): Promise<ConnectionItem[]>;
}

export interface CreateConnectionServiceOptions {
  readonly descriptors: readonly IntegrationDescriptor[];
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: { warn: (obj: Record<string, unknown>, msg: string) => void };
  readonly now?: () => Date;
  readonly bookLibrary?: Pick<BookLibraryProvider, 'thumbnailStatus'>;
}

interface ProbeOutcome {
  readonly state: ConnectionState;
  readonly checkedAt: string;
  readonly details: readonly ConnectionDetail[];
}

/** A blueprint plus a required url-kind variable: a test can at least check the address answers. */
export function urlKeyOf(descriptor: IntegrationDescriptor): string | undefined {
  if (!descriptor.blueprint) return undefined;
  return descriptor.envKeys.find((name) => envKindOf(descriptor, name) === 'url');
}

function isTestable(descriptor: IntegrationDescriptor): boolean {
  return urlKeyOf(descriptor) !== undefined;
}

function hasRequirements(descriptor: IntegrationDescriptor): boolean {
  return descriptor.envKeys.length > 0 || (descriptor.optionalEnvKeys ?? []).length > 0;
}

/**
 * Read-only view of which integrations are set up. It reports variable NAMES and whether each is
 * set, never values, URLs or hosts, and it never writes configuration.
 *
 * `reachable` only means the configured address answered an unauthenticated request. It does not
 * prove the key or credentials are valid.
 */
export function createConnectionService(options: CreateConnectionServiceOptions): ConnectionService {
  const { config, logger, bookLibrary } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const descriptors = options.descriptors.filter(hasRequirements);

  let cached: { readonly at: number; readonly items: ConnectionItem[] } | null = null;
  let inFlight: Promise<ConnectionItem[]> | null = null;

  function withLiveAdvisories(items: readonly ConnectionItem[]): ConnectionItem[] {
    const thumbStatus = bookLibrary?.thumbnailStatus?.();
    if (thumbStatus !== 'disabled') {
      return [...items];
    }
    return items.map((item) => {
      if (item.slug !== 'calibre-web') return item;
      if (item.state !== 'reachable' && item.state !== 'configured') return item;
      const existing = item.advisories ?? [];
      if (existing.includes(CALIBRE_THUMBNAIL_ADVISORY)) return item;
      return { ...item, advisories: [...existing, CALIBRE_THUMBNAIL_ADVISORY] };
    });
  }

  function envFor(descriptor: IntegrationDescriptor): ConnectionEnvVar[] {
    const env = integrationEnvFor(descriptor, config);
    const required = descriptor.envKeys.map((name) => ({
      name,
      required: true,
      set: env.isSet(name),
      kind: envKindOf(descriptor, name),
    }));
    const optional = (descriptor.optionalEnvKeys ?? []).map((name) => ({
      name,
      required: false,
      set: env.isSet(name),
      kind: envKindOf(descriptor, name),
    }));
    return [...required, ...optional];
  }

  async function probe(descriptor: IntegrationDescriptor): Promise<ProbeOutcome> {
    const checkedAt = now().toISOString();
    const blueprint = descriptor.blueprint;
    const base = blueprint?.getUrl(config, integrationEnvFor(descriptor, config)).trim().replace(/\/+$/, '') ?? '';
    if (!blueprint || base === '') {
      return { state: 'configured', checkedAt, details: [] };
    }
    const url = blueprint.healthProbePath ? `${base}${blueprint.healthProbePath}` : base;
    const describeHealth = blueprint.describeHealth;
    const result = await probeUrl({
      url,
      timeoutMs: config.statusProbeTimeoutMs,
      fetchImpl,
      ...(describeHealth ? { readBody: true } : {}),
    });
    if (result.state === 'offline') {
      logger?.warn(
        {
          slug: descriptor.slug,
          errorCode: result.errorCode,
          blocked: result.blockedReason !== undefined,
        },
        'Connection check failed',
      );
      return { state: 'unreachable', checkedAt, details: [] };
    }
    return {
      state: 'reachable',
      checkedAt,
      details: describeHealth && result.body !== undefined ? describeHealth(result.body) : [],
    };
  }

  async function run(): Promise<ConnectionItem[]> {
    return Promise.all(
      descriptors.map(async (descriptor): Promise<ConnectionItem> => {
        const env = envFor(descriptor);
        const required = env.filter((v) => v.required);
        const setCount = required.filter((v) => v.set).length;
        let state: ConnectionState;
        let checkedAt: string | null = null;
        let details: readonly ConnectionDetail[] = [];
        if (setCount === 0 && required.length > 0) {
          state = 'not_configured';
        } else if (setCount < required.length) {
          state = 'incomplete';
        } else if (required.length === 0 && !env.some((v) => v.set)) {
          state = 'not_configured';
        } else {
          const outcome = await probe(descriptor);
          state = outcome.state;
          checkedAt = outcome.checkedAt;
          details = outcome.details;
        }
        return {
          slug: descriptor.slug,
          name: descriptor.name,
          description: descriptor.description,
          icon: descriptor.icon,
          state,
          env,
          features: (descriptor.features ?? []).map((f) => f.id),
          checkedAt,
          testable: isTestable(descriptor),
          ...(details.length > 0 ? { details: [...details] } : {}),
        };
      }),
    );
  }

  async function list(): Promise<ConnectionItem[]> {
    if (cached && now().getTime() - cached.at < CONNECTION_CACHE_TTL_MS) {
      return withLiveAdvisories(cached.items);
    }
    if (inFlight) return inFlight.then(withLiveAdvisories);
    const startedAt = now().getTime();
    inFlight = run()
      .then((items) => {
        cached = { at: startedAt, items };
        return items;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight.then(withLiveAdvisories);
  }

  return { list };
}
