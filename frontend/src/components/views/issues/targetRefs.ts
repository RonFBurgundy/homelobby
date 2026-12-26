import type { IssueSummary } from '@homelobby/shared';
import type { DetailRef } from '../../../detail';
import { musicRef, seerrRef } from '../../../detail';

type IssueTarget = NonNullable<IssueSummary['target']>;

/** Teaches the Issues page which title window an issue's target opens, per issue provider. */
export interface IssueTargetRefResolver {
  readonly providerId: string;
  toDetailRef(target: IssueTarget): DetailRef | null;
}

export interface IssueTargetRefRegistry {
  /** Throws on a duplicate provider id. */
  register(resolver: IssueTargetRefResolver): () => void;
  resolve(issue: Pick<IssueSummary, 'provider' | 'target'>): DetailRef | null;
}

export function createIssueTargetRefRegistry(): IssueTargetRefRegistry {
  const resolvers = new Map<string, IssueTargetRefResolver>();
  return {
    register(resolver) {
      if (resolvers.has(resolver.providerId)) {
        throw new Error(`Duplicate issue target ref resolver: ${resolver.providerId}`);
      }
      resolvers.set(resolver.providerId, resolver);
      return () => {
        if (resolvers.get(resolver.providerId) === resolver) {
          resolvers.delete(resolver.providerId);
        }
      };
    },
    resolve(issue) {
      if (issue.target === null) return null;
      return resolvers.get(issue.provider)?.toDetailRef(issue.target) ?? null;
    },
  };
}

function numericId(id: string): number | null {
  const value = Number(id);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Providers whose issue targets are the same ids their title windows use. */
export const issueTargetRefs: IssueTargetRefRegistry = createIssueTargetRefRegistry();

issueTargetRefs.register({
  providerId: 'trackseerr',
  toDetailRef(target) {
    return (target.kind === 'album' || target.kind === 'artist') && target.id !== ''
      ? musicRef(target.kind, target.id)
      : null;
  },
});

// Ombi keys issues by the TMDB id; Seerr keys them by its own media id, which no window takes.
issueTargetRefs.register({
  providerId: 'ombi',
  toDetailRef(target) {
    const id = numericId(target.id);
    return id !== null && (target.kind === 'movie' || target.kind === 'tv')
      ? seerrRef(target.kind, id)
      : null;
  },
});
