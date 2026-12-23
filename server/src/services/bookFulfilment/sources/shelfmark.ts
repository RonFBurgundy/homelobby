import type { BookMetadataProvider } from '../../../providers/types.js';
import type {
  BookFulfilmentAsyncOutcome,
  BookFulfilmentBackend,
  BookFulfilmentSubmitResult,
} from '../types.js';

export const SHELFMARK_BACKEND_ID = 'shelfmark';
const LABEL = 'Shelfmark';
/**
 * Lower priority than AudioBookRequest (10) so automatic routing sends audiobooks to ABR when both
 * are configured, while ebooks (and audiobooks without ABR) go to Shelfmark.
 */
const PRIORITY = 20;
const BACKGROUND_FAILURE_NOTE = 'Shelfmark request failed — review manually';

function shouldRunAsyncAutoFulfill(
  bookMetadata: BookMetadataProvider,
  externalId: string | null | undefined,
  provider: string | null | undefined,
): boolean {
  if (bookMetadata.autoFulfillEnabled !== true || bookMetadata.shelfmarkUrl === null) {
    return false;
  }
  const rawExternalId = externalId?.trim() ?? '';
  const strippedExternalId = rawExternalId.startsWith('shelfmark:')
    ? rawExternalId.slice('shelfmark:'.length).trim()
    : rawExternalId;
  if (strippedExternalId.length === 0) {
    return false;
  }
  const effectiveProvider = provider ?? (rawExternalId.startsWith('ol:') ? 'metadata' : 'hardcover');
  return effectiveProvider !== 'metadata';
}

/**
 * Registers Shelfmark as a book & audiobook fulfilment backend. Wraps both the synchronous manual
 * forward (`POST /api/requests`) and the asynchronous auto-fulfil flow when `SHELFMARK_AUTO_FULFILL`
 * is enabled. Omits `listFulfilled` because Shelfmark completion is tracked via library reconciliation
 * (Calibre-Web / Audiobookshelf).
 */
export function createShelfmarkBackend(
  bookMetadata: BookMetadataProvider,
): BookFulfilmentBackend {
  return {
    id: SHELFMARK_BACKEND_ID,
    label: LABEL,
    kinds: ['ebook', 'audiobook'],
    priority: PRIORITY,
    isConfigured: () => bookMetadata.shelfmarkUrl !== null,

    async submit(user, input, ctx): Promise<BookFulfilmentSubmitResult> {
      if (shouldRunAsyncAutoFulfill(bookMetadata, input.externalId, input.provider)) {
        return {
          ref: null,
          note: 'Searching Shelfmark...',
          finish: async (signal: AbortSignal): Promise<BookFulfilmentAsyncOutcome> => {
            try {
              const result = await bookMetadata.submitShelfmarkRequest(user, input, { signal });
              if (signal.aborted) {
                return {};
              }
              if (result.autoFulfilled === true) {
                return { status: 'approved', note: 'Auto-queued in Shelfmark' };
              }
              if (result.forwarded && result.shelfmarkRequestId !== null) {
                return {
                  ref: String(result.shelfmarkRequestId),
                  note: `Sent to Shelfmark (#${result.shelfmarkRequestId})`,
                };
              }
              if (result.forwarded) {
                return { note: 'Sent to Shelfmark' };
              }
              return { note: '' };
            } catch (err) {
              if (!signal.aborted) {
                ctx.log.warn(
                  {
                    backend: SHELFMARK_BACKEND_ID,
                    err: err instanceof Error ? err.message : 'Unknown error',
                  },
                  'Background Shelfmark fulfillment failed',
                );
              }
              return { failureNote: BACKGROUND_FAILURE_NOTE };
            }
          },
        };
      }

      const result = await bookMetadata.submitShelfmarkRequest(user, input);
      if (result.autoFulfilled === true) {
        return {
          ref: null,
          status: 'approved',
          note: 'Auto-queued in Shelfmark',
        };
      }
      if (result.forwarded && result.shelfmarkRequestId !== null) {
        return {
          ref: String(result.shelfmarkRequestId),
          note: `Sent to Shelfmark (#${result.shelfmarkRequestId})`,
        };
      }
      if (result.forwarded) {
        return {
          ref: null,
          note: 'Sent to Shelfmark',
        };
      }
      return {
        ref: null,
        note: '',
      };
    },
  };
}
