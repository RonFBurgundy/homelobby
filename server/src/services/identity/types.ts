export interface IdentityLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  debug?(obj: Record<string, unknown>, msg: string): void;
}

/** Integration key used for the Home Lobby sign-in identity (Plex today). */
export const PLEX_INTEGRATION = 'plex';

/** How an identity row was written: by an account linker, at sign-in, or by the watcher's username guess. */
export type ExternalIdentitySource = 'linker' | 'signin' | 'fallback';

export interface ExternalIdentityInput {
  readonly userId: number;
  readonly integration: string;
  readonly externalId: string;
  readonly username?: string | null;
  readonly email?: string | null;
  /** Defaults to 'linker'. */
  readonly source?: ExternalIdentitySource;
}

export interface ExternalIdentity {
  readonly userId: number;
  readonly integration: string;
  readonly externalId: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly updatedAt: string;
}

export interface IdentityRef {
  readonly externalId?: string;
  readonly username?: string;
  readonly email?: string;
}
