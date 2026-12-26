import type {
  AuthUser,
  MediaRequestType,
  WatchlistMutation,
  WatchlistResponse,
} from '@homelobby/shared';

export interface WatchlistEntry {
  readonly mediaType: MediaRequestType;
  readonly tmdbId: number;
  readonly title: string | null;
  readonly addedAt: string | null;
}

export interface WatchlistAdapter {
  readonly id: string; // /^[a-z][a-z0-9-]{0,39}$/
  readonly label: string; // e.g. 'HomeLobby'
  readonly synced: boolean; // mirrors an external account
  isAvailableFor(user: AuthUser): Promise<boolean>;
  /** Optional: true when this user could sync with this adapter but HomeLobby lacks working access. */
  needsRelinkFor?(user: AuthUser): Promise<boolean>;
  list(user: AuthUser): Promise<readonly WatchlistEntry[]>;
  add(user: AuthUser, input: WatchlistMutation): Promise<void>; // idempotent
  remove(
    user: AuthUser,
    input: { readonly mediaType: MediaRequestType; readonly tmdbId: number },
  ): Promise<void>; // idempotent; absent item is not an error
}

export interface WatchlistSourceRegistry {
  register(adapter: WatchlistAdapter): void;
  list(): readonly WatchlistAdapter[];
}

export interface WatchlistImportSource {
  readonly id: string;
  isAvailable?(): boolean;
  listForImport(user: AuthUser): Promise<readonly WatchlistEntry[]>;
}

export interface WatchlistImportRegistry {
  register(source: WatchlistImportSource): void;
  list(): readonly WatchlistImportSource[];
}

export interface WatchlistLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface WatchlistService {
  resolve(user: AuthUser): Promise<WatchlistAdapter>;
  list(user: AuthUser): Promise<WatchlistResponse>;
  add(user: AuthUser, input: WatchlistMutation): Promise<void>;
  remove(
    user: AuthUser,
    input: { readonly mediaType: MediaRequestType; readonly tmdbId: number },
  ): Promise<void>;
}

/** Thrown by an adapter that has lost access for this user (e.g. revoked token). The service then falls back. */
export class WatchlistAccessLostError extends Error {
  constructor(
    readonly adapterId: string,
    message: string,
  ) {
    super(message);
    this.name = 'WatchlistAccessLostError';
  }
}

/** Thrown by a synced adapter when the external account cannot hold a given title. */
export class WatchlistItemUnsupportedError extends Error {
  constructor(
    readonly adapterId: string,
    readonly adapterLabel: string,
    message?: string,
  ) {
    super(message ?? `This title can't be added to your ${adapterLabel} watchlist`);
    this.name = 'WatchlistItemUnsupportedError';
  }
}

/** Thrown when a write is attempted while the instance is in read-only mode. */
export class WatchlistReadOnlyError extends Error {
  constructor(message = 'Watchlist changes are disabled on this instance') {
    super(message);
    this.name = 'WatchlistReadOnlyError';
  }
}

/** Thrown when a mutation cannot complete because the synced adapter lost access. */
export class WatchlistRelinkRequiredError extends Error {
  constructor(
    readonly adapterLabel: string,
    message?: string,
  ) {
    super(message ?? `Sign in with ${adapterLabel} again to change your watchlist`);
    this.name = 'WatchlistRelinkRequiredError';
  }
}
