import type { ConnectionTestResponse } from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import { validateServiceUrl } from '../security/ssrf.js';
import { urlKeyOf } from './connections.js';
import { declaredNames } from './integrationEnv.js';
import { probeErrorCode, probeUrl } from './probe.js';

type TestResult = ConnectionTestResponse['result'];

/** Fixed sentences only: upstream text, URLs and values never reach a response. */
const MESSAGES: Readonly<Record<TestResult, string>> = {
  ok: 'Connected and the credentials work.',
  reachable: "The address answered. This integration can't check credentials from here.",
  auth_failed: 'The service answered but rejected the credentials.',
  unreachable: "Couldn't reach the service at that address.",
  unexpected_response: 'The service answered, but not the way this integration expects.',
  blocked: "That address isn't allowed.",
  incomplete: 'Fill in every required field first.',
};

export interface ConnectionTester {
  /** Null when the slug is unknown or the integration has nothing to test (the route answers 404). */
  test(slug: string, values: Readonly<Record<string, string>>): Promise<ConnectionTestResponse> | null;
}

export interface CreateConnectionTesterOptions {
  readonly descriptors: readonly IntegrationDescriptor[];
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: { warn: (obj: Record<string, unknown>, msg: string) => void };
}

function respond(result: TestResult): ConnectionTestResponse {
  return { result, message: MESSAGES[result] };
}

/**
 * Tries values an admin just typed, once, and forgets them. Only typed values are used: the stored
 * environment is never merged in, so a changed address can never carry a configured key to another
 * host. Nothing typed is stored, logged or echoed back.
 */
export function createConnectionTester(options: CreateConnectionTesterOptions): ConnectionTester {
  const { config, logger } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const bySlug = new Map(options.descriptors.map((d) => [d.slug, d] as const));

  async function run(
    descriptor: IntegrationDescriptor,
    urlKey: string,
    typed: Readonly<Record<string, string>>,
  ): Promise<ConnectionTestResponse> {
    const declared = new Set(declaredNames(descriptor));
    const values: Record<string, string> = {};
    for (const [name, raw] of Object.entries(typed)) {
      if (declared.has(name)) values[name] = raw.trim();
    }
    if (descriptor.envKeys.some((name) => (values[name] ?? '') === '')) return respond('incomplete');

    const baseUrl = (values[urlKey] ?? '').replace(/\/+$/, '');
    const validation = validateServiceUrl(baseUrl);
    if (!validation.ok) return respond('blocked');

    try {
      if (descriptor.testConnection) {
        return respond(
          await descriptor.testConnection({
            baseUrl,
            values,
            fetchImpl,
            timeoutMs: config.statusProbeTimeoutMs,
          }),
        );
      }
      const probePath = descriptor.blueprint?.healthProbePath ?? '';
      const probe = await probeUrl({
        url: `${baseUrl}${probePath}`,
        timeoutMs: config.statusProbeTimeoutMs,
        fetchImpl,
      });
      if (probe.state === 'offline') {
        logger?.warn(
          { component: 'connections', slug: descriptor.slug, errorCode: probe.errorCode ?? 'unknown' },
          'Connection test failed',
        );
        return respond('unreachable');
      }
      return respond('reachable');
    } catch (err) {
      logger?.warn(
        { component: 'connections', slug: descriptor.slug, errorCode: probeErrorCode(err) ?? 'unknown' },
        'Connection test failed',
      );
      return respond('unreachable');
    }
  }

  return {
    test(slug, values) {
      const descriptor = bySlug.get(slug);
      const urlKey = descriptor ? urlKeyOf(descriptor) : undefined;
      if (!descriptor || urlKey === undefined) return null;
      return run(descriptor, urlKey, values);
    },
  };
}
