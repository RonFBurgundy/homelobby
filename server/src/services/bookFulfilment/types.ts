import type { AuthUser, BookRequestKind, CreateBookRequest } from '@homelobby/shared';

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface BookFulfilmentLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface BookFulfilmentSubmitContext {
  readonly log: BookFulfilmentLogger;
}

export interface BookFulfilmentSubmitResult {
  /** The id the backend tracks this request by; null when it cannot be followed up later. */
  readonly ref: string | null;
  /** Short note stored on the Home Lobby request, e.g. "Sent to AudioBookRequest". */
  readonly note: string;
}

/**
 * A service that fulfils book or audiobook requests on Home Lobby's behalf (AudioBookRequest, ...).
 * Home Lobby keeps its own request record with the requesting user; the backend only does the
 * downloading. Adding a backend means writing one of these and registering it from a descriptor's
 * `register.bookFulfilment` hook; the request route and the status watcher never change.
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
}

export interface BookFulfilmentRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(backend: BookFulfilmentBackend): void;
  list(): readonly BookFulfilmentBackend[];
  get(id: string): BookFulfilmentBackend | undefined;
  /** The configured backend that handles `kind`, or undefined when none does. */
  select(kind: BookRequestKind): BookFulfilmentBackend | undefined;
}
