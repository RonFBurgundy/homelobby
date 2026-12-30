import {
  ViewerRequestSchema,
  type AuthUser,
  type RequestStatus,
  type ViewerRequest,
} from '@homelobby/shared';
import { isVisible, type FeatureGate } from '../features/visibility.js';
import { redactLogError } from './redact.js';
import type {
  RequestSourceLogger,
  RequestSourceRegistry,
  SourceViewerRequest,
  ViewerRequestTarget,
} from './types.js';

/** Still on its way: a finished or turned-down request does not mark its title as requested. */
export function isOpenRequestStatus(status: RequestStatus): boolean {
  return status !== 'available' && status !== 'declined';
}

/** One window shows one request: the newest the viewer can cancel, else the newest. */
export function pickViewerRequest(
  candidates: ReadonlyArray<SourceViewerRequest & { readonly createdAt: string }>,
): SourceViewerRequest | null {
  const [best] = [...candidates].sort(
    (a, b) => Number(b.canCancel) - Number(a.canCancel) || b.createdAt.localeCompare(a.createdAt),
  );
  if (!best) return null;
  const { id, status, canCancel, cancelRemovesRecordOnly } = best;
  return { id, status, canCancel, cancelRemovesRecordOnly, requestedByViewer: true };
}

export interface FindViewerRequestOptions {
  readonly domain: string;
  readonly viewer: AuthUser;
  readonly target: ViewerRequestTarget;
  readonly features?: FeatureGate;
  readonly log: RequestSourceLogger;
}

/**
 * Asks every source of a domain for the viewer's open request, under the same gates as the generic
 * cancel route. A source that fails is logged and skipped, so this never fails a detail response.
 */
export async function findViewerRequest(
  registry: RequestSourceRegistry,
  { domain, viewer, target, features, log }: FindViewerRequestOptions,
): Promise<ViewerRequest | null> {
  for (const source of registry.forDomain(domain)) {
    try {
      if (
        !source.findViewerRequest ||
        !source.cancelRequest ||
        !source.isConfigured() ||
        !source.mediaTypes.includes(target.mediaType) ||
        !isVisible(features, source.featureIds, viewer)
      ) {
        continue;
      }
      const found = await source.findViewerRequest({ viewer, target, log });
      if (found) return ViewerRequestSchema.parse({ ...found, sourceId: source.id });
    } catch (err) {
      log.warn(
        { sourceId: source.id, err: redactLogError(err) },
        "Could not look up the viewer's request for this title",
      );
    }
  }
  return null;
}
