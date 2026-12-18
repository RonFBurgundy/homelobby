export * from './descriptors.js';
export {
  createIntegrationRegistry,
  type IntegrationInstances,
  type IntegrationRegistry,
} from './registry.js';
export { registerCapability, registerIntegrationRoutes } from './capabilities.js';
export * from './registries.js';
export type {
  CapabilityDeps,
  CapabilityShared,
  ClientRegistry,
  CoreLogger,
  CoreServices,
  CapabilityRegistrations,
  CapabilityRegistries,
  IntegrationBlueprint,
  IntegrationContext,
  IntegrationDescriptor,
  IntegrationInstance,
  RouteDeps,
  RouteGuards,
  ServiceBlueprint,
} from './types.js';
