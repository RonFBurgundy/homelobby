import { isFeatureMet } from '../features/availability';
import type { SearchGroup, SearchProvider, SearchRegistry } from './types';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isSearchSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

export function createSearchRegistry(): SearchRegistry {
  const providers: SearchProvider[] = [];
  return {
    register(provider: SearchProvider): () => void {
      if (!isSearchSlug(provider.id)) {
        throw new Error(`Invalid search provider id "${provider.id}": use a lowercase slug.`);
      }
      if (!isSearchSlug(provider.domain)) {
        throw new Error(`Invalid search domain "${provider.domain}" on provider "${provider.id}".`);
      }
      if (providers.some((existing) => existing.id === provider.id)) {
        throw new Error(`Search provider "${provider.id}" is already registered.`);
      }
      providers.push(provider);
      return () => {
        const at = providers.indexOf(provider);
        if (at !== -1) providers.splice(at, 1);
      };
    },
    list(available: ReadonlySet<string>): readonly SearchProvider[] {
      return providers
        .map((provider, index) => ({ provider, index }))
        .filter(({ provider }) => isFeatureMet(provider, available) && (provider.isEnabled?.() ?? true))
        .sort((a, b) => a.provider.order - b.provider.order || a.index - b.index)
        .map(({ provider }) => provider);
    },
  };
}

const DOMAIN_LABELS: Readonly<Record<string, string>> = {
  people: 'People',
  media: 'Movies & TV',
  music: 'Music',
  books: 'Books',
  audiobooks: 'Audiobooks',
};

export interface SearchDomainChip {
  readonly id: string;
  readonly label: string;
}

/** Unique provider domains in provider order; label falls back to the first provider's label. */
export function listSearchDomains(providers: readonly SearchProvider[]): SearchDomainChip[] {
  const chips: SearchDomainChip[] = [];
  for (const provider of providers) {
    if (!chips.some((chip) => chip.id === provider.domain)) {
      chips.push({ id: provider.domain, label: DOMAIN_LABELS[provider.domain] ?? provider.label });
    }
  }
  return chips;
}

export function resolveGroupDomains(
  group: SearchGroup,
  providers: readonly SearchProvider[],
): readonly string[] {
  if (group.domains !== undefined) {
    return group.domains;
  }
  const owner = providers.find((provider) => provider.id === group.providerId);
  return owner ? [owner.domain] : [];
}

export function groupMatchesDomain(
  group: SearchGroup,
  providers: readonly SearchProvider[],
  domain: string,
): boolean {
  if (domain === 'all') {
    return true;
  }
  const domains = resolveGroupDomains(group, providers);
  return domains.includes('all') || domains.includes(domain);
}

export function countGroupItems(groups: readonly SearchGroup[]): number {
  return groups.reduce((sum, group) => sum + group.items.length, 0);
}

export function countDomainItems(
  groups: readonly SearchGroup[],
  providers: readonly SearchProvider[],
  domain: string,
): number {
  return countGroupItems(groups.filter((group) => groupMatchesDomain(group, providers, domain)));
}
