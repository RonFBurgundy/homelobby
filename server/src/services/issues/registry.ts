import type { IssueProvider, IssueProviderRegistry } from './types.js';

const SLUG = /^[a-z][a-z0-9_-]{0,39}$/;

export function isIssueProviderSlug(value: string): boolean {
  return SLUG.test(value);
}

export function createIssueProviderRegistry(): IssueProviderRegistry {
  const providers = new Map<string, IssueProvider>();
  return {
    register(provider): void {
      if (!isIssueProviderSlug(provider.id)) {
        throw new Error(`Invalid issue provider id: "${provider.id}"`);
      }
      if (!isIssueProviderSlug(provider.domain)) {
        throw new Error(`Invalid issue provider domain: "${provider.domain}"`);
      }
      if (providers.has(provider.id)) {
        throw new Error(`Issue provider already registered: ${provider.id}`);
      }
      providers.set(provider.id, provider);
    },
    list(): readonly IssueProvider[] {
      return [...providers.values()];
    },
    get(id): IssueProvider | undefined {
      return providers.get(id);
    },
    forDomain(domain): readonly IssueProvider[] {
      return [...providers.values()].filter((p) => p.domain === domain);
    },
  };
}
