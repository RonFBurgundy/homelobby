import type { AuthUser, BookRequestKind, CreateBookRequest } from '@homelobby/shared';

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface BookFulfilmentLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface BookFulfilmentSubmitContext {
  readonly log: BookFulfilmentLogger;
}

/** Result of a deferred background fulfilment task (e.g. slow release search + auto-queue). */
export interface BookFulfilmentAsyncOutcome {
  readonly status?: 'approved';
  /** Replaces the initial note when the requester did not provide a custom note. */
  readonly note?: string;
  /** Recorded as the failure note (or appended to a custom note) when background work fails. */
  readonly failureNote?: string;
  /** Updated tracking id once the backend assigns one asynchronously. */
  readonly ref?: string | null;
}

export interface BookFulfilmentSubmitResult {
  /** The id the backend tracks this request by; null when it cannot be followed up later. */
  readonly ref: string | null;
  /** Short note stored on the Home Lobby request, e.g. "Sent to AudioBookRequest". */
  readonly note: string;
  /** True when the upstream request for `ref` already existed before this submit. */
  readonly preexisting?: boolean;
  /** Initial status stored on the Home Lobby request (defaults to `'pending'`). */
  readonly status?: 'pending' | 'approved';
  /**
   * Optional deferred fulfilment work executed after the Home Lobby request row is saved.
   * Only runs for newly created rows, and is aborted if the user cancels or the server shuts down.
   */
  readonly finish?: (signal: AbortSignal) => Promise<BookFulfilmentAsyncOutcome>;
}

/** Error thrown by a fulfilment backend when an upstream status code is known. */
export class BookFulfilmentError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'BookFulfilmentError';
    this.status = status;
  }
}

/** Extracts an HTTP status code from a backend error, or null for connection/network errors. */
export function extractFulfilmentErrorStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null;
  const candidate = err as { readonly status?: unknown; readonly statusCode?: unknown };
  if (typeof candidate.status === 'number' && Number.isInteger(candidate.status)) {
    return candidate.status;
  }
  if (typeof candidate.statusCode === 'number' && Number.isInteger(candidate.statusCode)) {
    return candidate.statusCode;
  }
  return null;
}

/**
 * True when a backend submit error should trigger fallback to the next configured backend:
 * connection/network errors (`status === null`) and 5xx server errors are eligible; 4xx validation
 * or client errors never fall back so a rejected request is not double-submitted.
 */
export function isFallbackEligibleError(err: unknown): boolean {
  const status = extractFulfilmentErrorStatus(err);
  return status === null || status >= 500;
}

export interface BookFulfilmentRoutingConfig {
  readonly ebook: string;
  readonly audiobook: string;
  readonly fallback: boolean;
}

/**
 * A service that fulfils book or audiobook requests on Home Lobby's behalf (AudioBookRequest,
 * Shelfmark, ...). Home Lobby keeps its own request record with the requesting user; the backend
 * only does the downloading. Adding a backend means writing one of these and registering it from a
 * descriptor's `register.bookFulfilment` hook; the request route and the status watcher never change.
 */
export interface BookFulfilmentBackend {
  /** Slug, unique across the registry; stored on requests it accepted. */
  readonly id: string;
  readonly label: string;
  /** Request kinds the backend can fulfil. */
  readonly kinds: readonly BookRequestKind[];
  /** Lower wins when several configured backends accept a kind. Ties keep registration order. */
  readonly priority: number;
  isConfigured(): boolean;
  /** Forwards one request. Throws when the backend could not accept it. */
  submit(
    user: AuthUser,
    input: CreateBookRequest,
    ctx: BookFulfilmentSubmitContext,
  ): Promise<BookFulfilmentSubmitResult>;
  /** Every tracking id the backend has fulfilled, in ONE upstream call. Omit to opt out of follow-up. */
  listFulfilled?(ctx: BookFulfilmentSubmitContext): Promise<ReadonlySet<string>>;
  /**
   * Withdraws a request upstream by the id `submit` returned. Throws when the backend could not.
   * Omit when the backend has no cancel API: its requests then cannot be cancelled past pending.
   */
  cancel?(ref: string): Promise<void>;
  /** Narrows `cancel` to the refs it can act on; absent means every ref. */
  canCancelRef?(ref: string): boolean;
  /**
   * Refs for upstream requests Home Lobby did not create. Cancelling one removes only the Home Lobby
   * row. `listFulfilled` must report the marked form too.
   */
  readonly unownedRefs?: {
    mark(ref: string): string;
    is(ref: string): boolean;
  };
}

export interface BookFulfilmentRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(backend: BookFulfilmentBackend): void;
  list(): readonly BookFulfilmentBackend[];
  /** Configured backends that support `kind`, ordered by priority ascending (registration order on ties). */
  listFor(kind: BookRequestKind): readonly BookFulfilmentBackend[];
  get(id: string): BookFulfilmentBackend | undefined;
  /** The configured backend that handles `kind` (honouring admin routing), or undefined when none does. */
  select(kind: BookRequestKind): BookFulfilmentBackend | undefined;
  /**
   * Ordered backends to try for `kind`: the selected backend first, followed by remaining
   * configured backends in priority order when fallback is enabled.
   */
  candidates(kind: BookRequestKind): readonly BookFulfilmentBackend[];
}
