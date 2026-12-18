import type { FastifyInstance } from 'fastify';
import type {
  CapabilityRegistries,
  CapabilityShared,
  IntegrationDescriptor,
  RouteDeps,
} from './types.js';
import { integrationEnvFor } from './env.js';

/**
 * Runs every descriptor's hook for one registry, in launchpad order unless a descriptor declares
 * a `registrationOrder` override for it. Ties keep launchpad order. Each hook gets the same
 * `{ client, clients, core }` shape; `client` is that descriptor's own client.
 */
export function registerCapability<K extends keyof CapabilityRegistries>(
  descriptors: readonly IntegrationDescriptor[],
  key: K,
  registry: CapabilityRegistries[K],
  shared: CapabilityShared,
): void {
  descriptors
    .map((descriptor, index) => ({ descriptor, index, order: descriptor.registrationOrder?.[key] ?? index }))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .forEach(({ descriptor }) => {
      descriptor.register?.[key]?.(registry, {
        client: shared.clients.get(descriptor),
        clients: shared.clients,
        core: shared.core,
        env: integrationEnvFor(descriptor, shared.core.config),
      });
    });
}

/**
 * Runs every descriptor's `registerRoutes` in launchpad order. Each hook gets the same shape as a
 * register hook (`client` is that descriptor's own client) plus the shared guards and services.
 */
export async function registerIntegrationRoutes(
  app: FastifyInstance,
  descriptors: readonly IntegrationDescriptor[],
  shared: CapabilityShared,
  extra: Pick<RouteDeps, 'guards' | 'quotas' | 'issueProviders' | 'channelPolicy'>,
): Promise<void> {
  for (const descriptor of descriptors) {
    await descriptor.registerRoutes?.(app, {
      client: shared.clients.get(descriptor),
      clients: shared.clients,
      core: shared.core,
      env: integrationEnvFor(descriptor, shared.core.config),
      ...extra,
    });
  }
}
