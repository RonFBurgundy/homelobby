export { createCollectionGapSourceRegistry } from './registry.js';
export {
  COLLECTION_GAPS_FAILURE_TTL_MS,
  COLLECTION_GAPS_PENDING_TTL_MS,
  COLLECTION_GAPS_TTL_MS,
  createCollectionGapsService,
  type CollectionGapsService,
  type CreateCollectionGapsServiceOptions,
} from './service.js';
export {
  CollectionGapUnavailableError,
  type CollectionGapListOptions,
  type CollectionGapListing,
  type CollectionGapLogger,
  type CollectionGapSource,
  type CollectionGapSourceRegistry,
} from './types.js';
