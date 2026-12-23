import type { AuthUser } from '@homelobby/shared';
import type { MediaRequestProvider } from '../../../providers/types.js';
import type { CandidateSource, RecommendationCandidate, WatchedTitle } from '../types.js';

/** Candidates from Seerr's per-title recommendations (`/{movie|tv}/{tmdbId}/recommendations`). */
export function createSeerrCandidateSource(deps: { readonly seerr: MediaRequestProvider }): CandidateSource {
  return {
    id: 'seerr',
    featureIds: ['movies_tv'],
    isConfigured: () => deps.seerr.isConfigured,
    async candidatesFor(_user: AuthUser, seed: WatchedTitle): Promise<RecommendationCandidate[]> {
      return deps.seerr.listRecommendations(seed.mediaType, seed.tmdbId);
    },
  };
}
