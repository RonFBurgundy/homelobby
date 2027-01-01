import type { AuthUser, BookSearchResult, CreateBookRequest } from '@homelobby/shared';
import {
  AudiobookRequestError,
  type AudiobookRequestClient,
  type AudiobookRequestManualEntry,
} from '../../../providers/audiobookrequest.js';
import type {
  BookFulfilmentBackend,
  BookFulfilmentLogger,
  BookFulfilmentSubmitResult,
} from '../types.js';

export const AUDIOBOOKREQUEST_BACKEND_ID = 'audiobookrequest';
const LABEL = 'AudioBookRequest';
/** Ahead of the built-in Shelfmark path, which is the fallback when no backend is configured. */
const PRIORITY = 10;
const MANUAL_REF_PREFIX = 'manual:';
/** Marks an ASIN someone requested in ABR itself. */
const UNOWNED_REF_PREFIX = 'external:';

/** Audible ASINs are 10 characters (`B0...` for audiobooks); an optional `abr:` prefix is dropped. */
const ASIN_PATTERN = /^(?:abr:)?([0-9A-Z]{10})$/;

function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function primaryTitle(title: string): string {
  return normalize(title.split(/[:(]/)[0] ?? title);
}

function surname(author: string): string {
  const words = normalize(author).split(' ').filter((w) => w.length > 0);
  return words[words.length - 1] ?? '';
}

/** Best Audible match for a request that carries no ASIN: same main title and a shared author surname. */
function pickMatch(
  input: CreateBookRequest,
  candidates: readonly BookSearchResult[],
): BookSearchResult | null {
  const wanted = primaryTitle(input.title);
  if (wanted.length === 0) return null;
  const wantedSurnames = input.authors.map(surname).filter((s) => s.length > 0);
  for (const candidate of candidates) {
    if (primaryTitle(candidate.title) !== wanted) continue;
    if (wantedSurnames.length === 0) return candidate;
    const candidateSurnames = new Set(candidate.authors.map(surname));
    if (wantedSurnames.some((s) => candidateSurnames.has(s))) return candidate;
  }
  return null;
}

function sanitizeForNote(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120);
}

/**
 * Registers AudioBookRequest as an audiobook fulfilment backend. Home Lobby sends every request under
 * one service key and records the real requester itself; when the key may write notes, ABR's own UI
 * also shows who asked.
 */
export function createAudiobookRequestBackend(
  client: AudiobookRequestClient,
): BookFulfilmentBackend {
  let warnedNoteForbidden = false;

  async function annotate(
    asin: string,
    user: AuthUser,
    log: BookFulfilmentLogger,
  ): Promise<void> {
    try {
      const outcome = await client.setNote(
        asin,
        `Requested by ${sanitizeForNote(user.username)} via Home Lobby`,
      );
      if (outcome === 'forbidden' && !warnedNoteForbidden) {
        warnedNoteForbidden = true;
        log.warn(
          { backend: AUDIOBOOKREQUEST_BACKEND_ID },
          'AudioBookRequest key cannot set request notes (not an admin key); requester attribution stays in Home Lobby',
        );
      }
    } catch (err) {
      log.warn(
        { backend: AUDIOBOOKREQUEST_BACKEND_ID, err: err instanceof Error ? err.message : 'unknown error' },
        'Could not set the AudioBookRequest request note',
      );
    }
  }

  async function resolveAsin(input: CreateBookRequest): Promise<string | null> {
    const direct = ASIN_PATTERN.exec((input.externalId ?? '').trim());
    if (direct?.[1]) return direct[1];
    const query = [input.title, input.authors[0]].filter((p): p is string => !!p).join(' ');
    return pickMatch(input, await client.search(query, 0))?.externalId ?? null;
  }

  async function requestManually(input: CreateBookRequest): Promise<BookFulfilmentSubmitResult> {
    const author = input.authors.join(', ');
    const before = new Set((await client.listManualRequests()).map((m) => m.id));
    const after = await client.createManualRequest({ title: input.title, author });
    const wantedTitle = normalize(input.title);
    const created: AudiobookRequestManualEntry | undefined =
      after.find((m) => !before.has(m.id) && normalize(m.title) === wantedTitle) ??
      after.find((m) => normalize(m.title) === wantedTitle && normalize(m.authors.join(' ')) === normalize(author));
    return {
      ref: created ? `${MANUAL_REF_PREFIX}${created.id}` : null,
      note: `Sent to ${LABEL} (manual request)`,
    };
  }

  return {
    id: AUDIOBOOKREQUEST_BACKEND_ID,
    label: LABEL,
    kinds: ['audiobook'],
    priority: PRIORITY,
    isConfigured: () => client.isConfigured,

    async submit(user, input, ctx): Promise<BookFulfilmentSubmitResult> {
      const asin = await resolveAsin(input);
      if (asin !== null) {
        const outcome = await client.createRequest(asin);
        if (outcome !== 'not_found') {
          // An existing ABR request carries someone else's note; only label the ones we create.
          if (outcome === 'created') await annotate(asin, user, ctx.log);
          return {
            ref: asin,
            preexisting: outcome === 'already_requested',
            note: outcome === 'already_requested' ? `Already requested in ${LABEL}` : `Sent to ${LABEL}`,
          };
        }
      }
      return requestManually(input);
    },

    // ABR deletes by ASIN only; manual requests have no delete endpoint.
    canCancelRef: (ref) => ASIN_PATTERN.test(ref),

    unownedRefs: {
      mark: (ref) => `${UNOWNED_REF_PREFIX}${ref}`,
      is: (ref) => ref.startsWith(UNOWNED_REF_PREFIX),
    },

    async cancel(ref): Promise<void> {
      const asin = ASIN_PATTERN.exec(ref)?.[1];
      if (!asin) {
        throw new AudiobookRequestError('AudioBookRequest cannot cancel this request');
      }
      await client.deleteRequest(asin);
    },

    async listFulfilled(ctx): Promise<ReadonlySet<string>> {
      const fulfilled = new Set<string>();
      for (const entry of await client.listRequests('fulfilled')) {
        fulfilled.add(entry.asin);
        fulfilled.add(`${UNOWNED_REF_PREFIX}${entry.asin}`);
      }
      try {
        for (const entry of await client.listManualRequests()) {
          if (entry.fulfilled) fulfilled.add(`${MANUAL_REF_PREFIX}${entry.id}`);
        }
      } catch (err) {
        if (!(err instanceof AudiobookRequestError)) throw err;
        ctx.log.warn(
          { backend: AUDIOBOOKREQUEST_BACKEND_ID, err: err.message },
          'Could not list AudioBookRequest manual requests',
        );
      }
      return fulfilled;
    },
  };
}
