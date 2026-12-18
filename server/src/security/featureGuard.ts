import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerAsyncHookHandler,
  preHandlerHookHandler,
} from 'fastify';
import type { IntegrationDescriptor } from '../integrations/types.js';
import type { ExtraFeature, FeatureService } from '../services/features/index.js';

/** The route path prefixes one feature owns. */
export interface FeatureRouteRule {
  readonly featureId: string;
  readonly prefixes: readonly string[];
}

export interface FeatureGuardOptions {
  /** Getter, because the service is built after the first routes are registered. */
  readonly features: () => FeatureService;
  readonly rules: readonly FeatureRouteRule[];
}

export const FEATURE_DISABLED_CODE = 'feature_disabled';
const ADMIN_PREFIX = ['api', 'admin'];

const segmentsOf = (path: string): string[] => path.split('/').filter((s) => s.length > 0);

/** Collects the prefixes every integration contribution and app feature declares. */
export function collectFeatureRules(
  descriptors: readonly IntegrationDescriptor[],
  extra: readonly ExtraFeature[],
): FeatureRouteRule[] {
  const rules: FeatureRouteRule[] = [];
  for (const descriptor of descriptors) {
    for (const contribution of descriptor.features ?? []) {
      if (contribution.routePrefixes?.length) {
        rules.push({ featureId: contribution.id, prefixes: contribution.routePrefixes });
      }
    }
  }
  for (const feature of extra) {
    if (feature.routePrefixes?.length) {
      rules.push({ featureId: feature.id, prefixes: feature.routePrefixes });
    }
  }
  return rules;
}

interface PrefixEntry {
  readonly segments: readonly string[];
  readonly ids: Set<string>;
}

/**
 * Resolves the feature ids that rule a URL: the longest matching prefix (whole path segments
 * only) wins, and every feature that claims that same prefix is returned.
 */
export function createFeatureMatcher(
  rules: readonly FeatureRouteRule[],
): (url: string) => readonly string[] {
  const byPrefix = new Map<string, PrefixEntry>();
  for (const rule of rules) {
    for (const prefix of rule.prefixes) {
      const segments = segmentsOf(prefix);
      if (segments.length === 0) continue;
      const key = segments.join('/');
      const entry = byPrefix.get(key);
      if (entry) entry.ids.add(rule.featureId);
      else byPrefix.set(key, { segments, ids: new Set([rule.featureId]) });
    }
  }
  const entries = [...byPrefix.values()].sort((a, b) => b.segments.length - a.segments.length);
  return (url) => {
    const path = segmentsOf(url.split('?')[0] ?? '');
    if (ADMIN_PREFIX.every((segment, i) => path[i] === segment)) return [];
    const hit = entries.find(
      (entry) =>
        entry.segments.length <= path.length &&
        entry.segments.every((segment, i) => path[i] === segment),
    );
    return hit ? [...hit.ids] : [];
  };
}

type AnyPreHandler = preHandlerHookHandler | preHandlerAsyncHookHandler;

/**
 * Refuses routes under a switched-off feature with 403 `feature_disabled`. The check is appended
 * to the END of each route's own preHandlers, so signed-out and CSRF answers are unchanged and a
 * signed-out caller learns nothing about switches. Call before any route is registered.
 */
export function installFeatureGuard(app: FastifyInstance, options: FeatureGuardOptions): void {
  const match = createFeatureMatcher(options.rules);
  app.addHook('onRoute', (route) => {
    const ids = match(route.url);
    if (ids.length === 0) return;
    const guard = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      if (options.features().canUse(ids, request.authSession?.user)) return;
      await reply
        .code(403)
        .send({ error: 'This feature is turned off', code: FEATURE_DISABLED_CODE });
    };
    const existing = route.preHandler;
    const list: AnyPreHandler[] = Array.isArray(existing) ? existing : existing ? [existing] : [];
    route.preHandler = [...list, guard];
  });
}
