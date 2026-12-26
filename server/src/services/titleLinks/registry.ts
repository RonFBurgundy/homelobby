import type { ResolvedTitleLink, ServiceItem, TitleLinkTarget } from '@homelobby/shared';
import { listVisibleServicesForUser } from '../../db/services.js';
import { validateServiceUrl } from '../../security/ssrf.js';
import { isVisible } from '../features/visibility.js';
import { BUILTIN_TITLE_LINK_ADAPTERS } from './adapters/index.js';
import type {
  TitleLinkAdapter,
  TitleLinkRegistry,
  TitleLinkResult,
} from './types.js';

const ADAPTER_ID_RE = /^[a-z][a-z0-9-]{0,39}$/;

function resolveWithServices(
  adapter: TitleLinkAdapter,
  target: TitleLinkTarget,
  servicesBySlug: ReadonlyMap<string, ServiceItem>,
): TitleLinkResult | null {
  if (!adapter.kinds.includes(target.kind)) {
    return null;
  }

  let matchedService: ServiceItem | undefined;
  for (const slug of adapter.serviceSlugs) {
    const candidate = servicesBySlug.get(slug);
    if (candidate) {
      matchedService = candidate;
      break;
    }
  }

  if (!matchedService || matchedService.launchUrl === null) {
    return null;
  }

  const baseValidation = validateServiceUrl(matchedService.launchUrl);
  if (!baseValidation.ok || !baseValidation.url) {
    return null;
  }

  const built = adapter.build(target.kind, target.id, baseValidation.url);
  if (!built) {
    return null;
  }

  const resultValidation = validateServiceUrl(built.toString());
  if (!resultValidation.ok || !resultValidation.url) {
    return null;
  }

  const label = adapter.label(matchedService.name).trim();
  if (label.length === 0) {
    return null;
  }

  return {
    url: resultValidation.url.toString(),
    label,
  };
}

export function createTitleLinkRegistry(
  initial: readonly TitleLinkAdapter[] = [],
): TitleLinkRegistry {
  const adapters = new Map<string, TitleLinkAdapter>();

  const registry: TitleLinkRegistry = {
    register(adapter): void {
      if (!ADAPTER_ID_RE.test(adapter.id)) {
        throw new Error(`Invalid title-link adapter id: "${adapter.id}"`);
      }
      if (adapters.has(adapter.id)) {
        throw new Error(`Title-link adapter already registered: ${adapter.id}`);
      }
      adapters.set(adapter.id, adapter);
    },

    get: (id) => adapters.get(id),

    list: () => [...adapters.values()],

    resolveOne(target, options): TitleLinkResult | null {
      const adapter = adapters.get(target.integration);
      if (!adapter) {
        return null;
      }
      const requiredFeatures = adapter.featureIdsForKind?.(target.kind) ?? adapter.featureIds;
      if (!isVisible(options.features, requiredFeatures, options.viewer)) {
        return null;
      }
      const visible = listVisibleServicesForUser(options.db, options.viewer);
      const servicesBySlug = new Map(visible.map((service) => [service.slug, service]));
      return resolveWithServices(adapter, target, servicesBySlug);
    },

    resolveMany(targets, options): ResolvedTitleLink[] {
      if (targets.length === 0) {
        return [];
      }
      const visible = listVisibleServicesForUser(options.db, options.viewer);
      const servicesBySlug = new Map(visible.map((service) => [service.slug, service]));
      const links: ResolvedTitleLink[] = [];

      for (const target of targets) {
        const adapter = adapters.get(target.integration);
        if (!adapter) {
          links.push({
            integration: target.integration,
            kind: target.kind,
            id: target.id,
            url: null,
            label: null,
          });
          continue;
        }

        const requiredFeatures = adapter.featureIdsForKind?.(target.kind) ?? adapter.featureIds;
        if (!isVisible(options.features, requiredFeatures, options.viewer)) {
          continue;
        }

        const resolved = resolveWithServices(adapter, target, servicesBySlug);
        links.push({
          integration: target.integration,
          kind: target.kind,
          id: target.id,
          url: resolved?.url ?? null,
          label: resolved?.label ?? null,
        });
      }

      return links;
    },
  };

  for (const adapter of initial) {
    registry.register(adapter);
  }
  return registry;
}

export function createDefaultTitleLinkRegistry(
  extra: readonly TitleLinkAdapter[] = [],
): TitleLinkRegistry {
  return createTitleLinkRegistry([...BUILTIN_TITLE_LINK_ADAPTERS, ...extra]);
}
