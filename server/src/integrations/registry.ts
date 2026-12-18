import type { AppConfig } from '../config.js';
import type { AccountLinker, ProviderSummary } from '../providers/types.js';
import type {
  ClientRegistry,
  IntegrationContext,
  IntegrationDescriptor,
  IntegrationInstance,
  ServiceBlueprint,
} from './types.js';
import { integrationEnvFor } from './env.js';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface IntegrationRegistry {
  register(descriptor: IntegrationDescriptor): void;
  get(slug: string): IntegrationDescriptor | undefined;
  list(): readonly IntegrationDescriptor[];
  /** Launchpad blueprints in registration order, for descriptors that declare one. */
  blueprints(config: AppConfig): readonly ServiceBlueprint[];
  instantiate(ctx: Omit<IntegrationContext, 'env'>): IntegrationInstances;
}

export interface IntegrationInstances {
  /** Every instantiated client by descriptor slug, for the capability hooks. */
  readonly clients: ClientRegistry;
  /** Typed facade lookup: the descriptor carries the provider type. */
  provider<P>(descriptor: IntegrationDescriptor<P>): P | undefined;
  linkers(): readonly AccountLinker[];
  summaries(): ProviderSummary[];
}

export function createIntegrationRegistry(
  initial: readonly IntegrationDescriptor[] = [],
): IntegrationRegistry {
  const descriptors = new Map<string, IntegrationDescriptor>();

  const registry: IntegrationRegistry = {
    register(descriptor) {
      if (!SLUG_PATTERN.test(descriptor.slug)) {
        throw new Error(`Invalid integration slug: "${descriptor.slug}"`);
      }
      if (descriptors.has(descriptor.slug)) {
        throw new Error(`Duplicate integration slug: "${descriptor.slug}"`);
      }
      descriptors.set(descriptor.slug, descriptor);
    },
    get: (slug) => descriptors.get(slug),
    list: () => [...descriptors.values()],
    blueprints(config) {
      const out: ServiceBlueprint[] = [];
      for (const d of descriptors.values()) {
        if (d.blueprint) {
          out.push({
            slug: d.slug,
            name: d.name,
            description: d.description,
            categories: d.categories,
            icon: d.icon,
            ...d.blueprint,
            env: integrationEnvFor(d, config),
          });
        }
      }
      return out;
    },
    instantiate(ctx) {
      const instances = new Map<string, IntegrationInstance>();
      for (const d of descriptors.values()) {
        instances.set(d.slug, d.create({ ...ctx, env: integrationEnvFor(d, ctx.config) }));
      }
      // Safe: each instance was produced by the descriptor with the same slug, whose `create` is typed to P.
      const providerOf = <P>(descriptor: IntegrationDescriptor<P>): P | undefined =>
        instances.get(descriptor.slug)?.provider as P | undefined;
      const clients: ClientRegistry = {
        get: providerOf,
        slugs: () =>
          [...instances.entries()].filter(([, i]) => i.provider !== undefined).map(([slug]) => slug),
      };
      return {
        clients,
        provider: providerOf,
        linkers() {
          const out: AccountLinker[] = [];
          for (const i of instances.values()) {
            if (i.linker) {
              out.push(i.linker);
            }
          }
          return out;
        },
        summaries() {
          const rows: { order: number; seq: number; summary: ProviderSummary }[] = [];
          let seq = 0;
          for (const d of descriptors.values()) {
            for (const summary of instances.get(d.slug)?.summaries?.() ?? []) {
              rows.push({ order: d.summaryOrder ?? Number.MAX_SAFE_INTEGER, seq: seq++, summary });
            }
          }
          rows.sort((a, b) => a.order - b.order || a.seq - b.seq);
          return rows.map((r) => r.summary);
        },
      };
    },
  };

  for (const d of initial) {
    registry.register(d);
  }
  return registry;
}
