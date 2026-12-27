import type { IssueProviderInfo } from '@homelobby/shared';
import type { ReportIssueDescriptor } from './issuesRegistry';

/** One searchable title the Issues page can start a report for. */
export interface IssueTargetHit {
  readonly key: string;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly imageUrl?: string | null;
  /** False when the title exists but cannot be reported yet; `unavailableReason` says why. */
  readonly selectable: boolean;
  readonly unavailableReason?: string;
  /** Builds the report descriptor; null when the upstream cannot take a report for this title. */
  readonly toDescriptor: () => Promise<ReportIssueDescriptor | null>;
}

export interface IssueTargetSearchContext {
  readonly providers: readonly IssueProviderInfo[];
  readonly signal: AbortSignal;
}

/**
 * One reportable domain. A new domain registers a searcher (and its descriptor builder) and shows up
 * in the picker with no change to the picker itself.
 */
export interface IssueTargetSearcher {
  /** Lowercase slug; also the tab id. */
  readonly id: string;
  readonly label: string;
  /** Needs an issue provider in this domain... */
  readonly providerDomain: string;
  /** ...that accepts this target kind, when the provider is multi-kind (`kindDomains`). */
  readonly issueKind?: string;
  /** ...and this feature to be available to the viewer. */
  readonly featureId: string;
  readonly order: number;
  search(query: string, ctx: IssueTargetSearchContext): Promise<readonly IssueTargetHit[]>;
}

export interface IssueTargetSearchRegistry {
  /** Throws on an invalid or duplicate id. */
  register(searcher: IssueTargetSearcher): () => void;
  list(): readonly IssueTargetSearcher[];
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export function createIssueTargetSearchRegistry(): IssueTargetSearchRegistry {
  const searchers: IssueTargetSearcher[] = [];
  return {
    register(searcher) {
      if (!ID_PATTERN.test(searcher.id)) {
        throw new Error(`Invalid issue target searcher id: ${searcher.id}`);
      }
      if (searchers.some((existing) => existing.id === searcher.id)) {
        throw new Error(`Duplicate issue target searcher: ${searcher.id}`);
      }
      searchers.push(searcher);
      return () => {
        const idx = searchers.indexOf(searcher);
        if (idx !== -1) searchers.splice(idx, 1);
      };
    },
    list() {
      return [...searchers].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    },
  };
}

export interface IssueTargetSearcherModule {
  readonly searcher?: IssueTargetSearcher;
}

function createDefaultRegistry(): IssueTargetSearchRegistry {
  const registry = createIssueTargetSearchRegistry();
  const modules = import.meta.glob<IssueTargetSearcherModule>('./searchers/*.searcher.ts', {
    eager: true,
  });
  for (const path of Object.keys(modules).sort()) {
    const searcher = modules[path]?.searcher;
    if (searcher) registry.register(searcher);
  }
  return registry;
}

/** App registry of reportable domains; built-ins load from `./searchers/*.searcher.ts`. */
export const issueTargetSearchers: IssueTargetSearchRegistry = createDefaultRegistry();

function providerMatchesSearcher(
  provider: IssueProviderInfo,
  searcher: Pick<IssueTargetSearcher, 'providerDomain' | 'issueKind'>,
): boolean {
  if (provider.domain !== searcher.providerDomain) return false;
  if (provider.capabilities.create !== true) return false;
  if (searcher.issueKind === undefined || provider.kindDomains === undefined) return true;
  return searcher.issueKind in provider.kindDomains;
}

/** True when a create-capable issue provider in the searcher's domain accepts its kind. */
export function providerAcceptsSearcher(
  providers: readonly IssueProviderInfo[],
  searcher: IssueTargetSearcher,
): boolean {
  return providers.some((provider) => providerMatchesSearcher(provider, searcher));
}

/** Searchers the viewer can actually file a report through, in tab order. */
export function availableIssueSearchers(
  registry: IssueTargetSearchRegistry,
  providers: readonly IssueProviderInfo[],
  featureAvailable: (id: string) => boolean,
): readonly IssueTargetSearcher[] {
  return registry
    .list()
    .filter(
      (searcher) =>
        featureAvailable(searcher.featureId) && providerAcceptsSearcher(providers, searcher),
    );
}

/** The create-capable issue provider id serving a searcher's domain (first match). */
export function providerIdFor(
  providers: readonly IssueProviderInfo[],
  searcher: Pick<IssueTargetSearcher, 'providerDomain' | 'issueKind'>,
  fallback: string,
): string {
  const found = providers.find((provider) => providerMatchesSearcher(provider, searcher));
  return found?.id ?? fallback;
}
