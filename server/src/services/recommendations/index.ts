export type {
  CandidateSource,
  CandidateSourceRegistry,
  RecommendationCandidate,
  RecommendationLogger,
  TasteSource,
  TasteSourceRegistry,
  TitleRef,
  WatchedTitle,
} from './types.js';
export { createCandidateSourceRegistry, createTasteSourceRegistry } from './registry.js';
export {
  createRecommendationsService,
  RECOMMENDATION_CACHE_MAX_ENTRIES,
  RECOMMENDATION_CACHE_TTL_MS,
  RECOMMENDATION_CONCURRENCY,
  RECOMMENDATION_LIMIT,
  RECOMMENDATION_PARTIAL_TTL_MS,
  RECOMMENDATION_SEED_COUNT,
  RECOMMENDATION_WATCHED_WINDOW,
  type CreateRecommendationsServiceOptions,
  type RecommendationsService,
} from './service.js';
export { createTautulliTasteSource } from './sources/tautulli.js';
export { createJellystatTasteSource } from './sources/jellystat.js';
export { createSeerrCandidateSource } from './sources/seerr.js';
