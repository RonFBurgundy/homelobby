import type { UptimeSource, UptimeSourceRegistry } from './types.js';

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;

export function createUptimeSourceRegistry(
  initial: readonly UptimeSource[] = [],
): UptimeSourceRegistry {
  const list: UptimeSource[] = [];
  const registry: UptimeSourceRegistry = {
    register(source): void {
      if (!SLUG.test(source.id)) {
        throw new Error(`Invalid uptime source id: "${source.id}"`);
      }
      if (list.some((s) => s.id === source.id)) {
        throw new Error(`Uptime source already registered: ${source.id}`);
      }
      list.push(source);
    },
    sources: () => [...list],
  };
  for (const source of initial) registry.register(source);
  return registry;
}
