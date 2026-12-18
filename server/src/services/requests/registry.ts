import type { RequestSource, RequestSourceRegistry } from './types.js';

const SLUG = /^[a-z][a-z0-9_-]{0,39}$/;

export function isRequestSourceSlug(value: string): boolean {
  return SLUG.test(value);
}

export function createRequestSourceRegistry(): RequestSourceRegistry {
  const sources = new Map<string, RequestSource>();
  return {
    register(source): void {
      if (!isRequestSourceSlug(source.id)) {
        throw new Error(`Invalid request source id: "${source.id}"`);
      }
      if (!isRequestSourceSlug(source.domain)) {
        throw new Error(`Invalid request source domain: "${source.domain}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Request source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list(): readonly RequestSource[] {
      return [...sources.values()];
    },
    get(id): RequestSource | undefined {
      return sources.get(id);
    },
    forDomain(domain): readonly RequestSource[] {
      return [...sources.values()].filter((s) => s.domain === domain);
    },
  };
}
