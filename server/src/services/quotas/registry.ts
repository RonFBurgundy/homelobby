import type { LocalQuotaDefinition, QuotaRegistry } from './types.js';

const SLUG = /^[a-z0-9_]+$/;

export function isQuotaSlug(value: string): boolean {
  return SLUG.test(value);
}

export function createQuotaRegistry(): QuotaRegistry {
  const defs = new Map<string, LocalQuotaDefinition>();
  const keyOf = (integration: string, kind: string): string => `${integration}/${kind}`;
  return {
    register(def): void {
      if (!isQuotaSlug(def.integration)) {
        throw new Error(`Invalid quota integration slug: "${def.integration}"`);
      }
      if (!isQuotaSlug(def.kind)) {
        throw new Error(`Invalid quota kind slug: "${def.kind}"`);
      }
      const key = keyOf(def.integration, def.kind);
      if (defs.has(key)) {
        throw new Error(`Quota already registered: ${key}`);
      }
      defs.set(key, def);
    },
    list(): readonly LocalQuotaDefinition[] {
      return [...defs.values()];
    },
    get(integration, kind): LocalQuotaDefinition | undefined {
      return defs.get(keyOf(integration, kind));
    },
  };
}
