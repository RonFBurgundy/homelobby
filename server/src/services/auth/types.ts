import type { AuthUser, UserRole } from '@homelobby/shared';
import type Database from 'better-sqlite3';
import type { IdentitySignInPolicy } from '../../db/index.js';

/** The verified identity an adapter hands to the core after a successful sign-in. */
export interface AuthIdentity {
  readonly provider: string;
  readonly externalId: string;
  readonly username: string;
  readonly email: string | null;
  /** True only when the provider vouches for the email (plex.tv account emails count as verified). */
  readonly emailVerified: boolean;
  readonly thumb: string | null;
  readonly role: UserRole;
  /** Authentication assurance the provider reported for this sign-in (OIDC `amr` / `acr`). Never stored. */
  readonly assurance?: AuthAssurance;
}

export interface AuthAssurance {
  readonly amr: readonly string[];
  readonly acr: string | null;
}

export type AuthProviderKind = 'redirect' | 'credentials' | 'code';

export interface AuthStartContext {
  readonly forwardUrl: string | undefined;
}

export interface AuthStartResult {
  /** Opaque client-visible reference for the pending sign-in. */
  readonly clientRef: string;
  /** Redirect providers only; code providers return `code` in publicData instead. */
  readonly authUrl?: string;
  /** Kept server-side between start and complete (e.g. the Plex PIN code); never sent to the client. */
  readonly secret: string;
  /** Extra fields returned to the client alongside clientRef/authUrl. */
  readonly publicData?: Readonly<Record<string, string | number>>;
}

export interface AuthCompleteContext {
  readonly clientRef: string;
  readonly secret: string;
  readonly input: unknown;
}

export type AuthCompleteResult =
  | { readonly status: 'pending' }
  | {
      readonly status: 'denied';
      readonly reason: string;
      /** Short machine code (/^[a-z_]{1,40}$/) the callback redirect hands to the login page. */
      readonly code?: string;
    }
  | { readonly status: 'ok'; readonly identity: AuthIdentity };

export interface AuthCredentialsContext {
  readonly username: string;
  readonly password: string;
}

export type AuthCredentialsResult =
  /** `reason` is logged only; `message`, when set, is the safe text the person signing in sees instead of the generic one. */
  | { readonly status: 'denied'; readonly reason: string; readonly message?: string }
  | { readonly status: 'ok'; readonly identity: AuthIdentity };

export interface AuthProviderAdapter {
  /** Lowercase id matching /^[a-z][a-z0-9-]*$/; becomes part of the route path. */
  readonly id: string;
  readonly label: string;
  readonly kind: AuthProviderKind;
  /** True when the identity provider returns the browser to `GET /api/auth/<id>/callback`. */
  readonly handlesCallback?: boolean;
  /**
   * True when the provider enforces its own second factor (an OIDC IdP with MFA). Such sign-ins skip
   * HomeLobby's authenticator step while the admin's "trust provider MFA" setting is on.
   */
  readonly providesSecondFactor?: boolean;
  /**
   * When present, a provider-enforced second factor only counts for sign-ins where this returns true
   * (e.g. the ID token's `amr` lists a multi-factor method). Without it, `providesSecondFactor` is enough.
   */
  secondFactorReported?(identity: AuthIdentity): boolean;
  /**
   * True when the upstream account has its own two-factor sign-in that HomeLobby cannot verify (Plex:
   * plex.tv account 2FA). Only used to decide whether to suggest an authenticator app. It does NOT skip
   * HomeLobby's TOTP step-up: a user who enrolled still gets asked for a code. Use `providesSecondFactor`
   * for providers whose second step HomeLobby may trust.
   */
  readonly accountSecondFactor?: boolean;
  isConfigured(): boolean;
  /**
   * True when this provider, as configured, can hand out the admin role on its own (Plex server owner,
   * Jellyfin administrators, OIDC admin groups). Absent means false. While no admin exists and no
   * provider can, the first sign-in becomes the admin.
   */
  canGrantAdmin?(): boolean;
  /**
   * Optional async refresh of whatever `isConfigured` reads from a cache (e.g. an upstream capability probe).
   * Implementations cache the answer themselves; the routes call this before checking `isConfigured`.
   */
  refresh?(): Promise<void>;
  signInPolicy(): IdentitySignInPolicy;
  start?(ctx: AuthStartContext): Promise<AuthStartResult>;
  complete?(ctx: AuthCompleteContext): Promise<AuthCompleteResult>;
  verifyCredentials?(ctx: AuthCredentialsContext): Promise<AuthCredentialsResult>;
  /** Runs after a successful sign-in with this provider, for the identity rows the provider owns. */
  onSignIn?(user: AuthUser, ctx: AuthSignInContext): void;
}

export interface AuthSignInContext {
  readonly db: Database.Database;
  readonly logger: { info(obj: Record<string, unknown>, msg: string): void };
}

export interface AuthProviderRegistry {
  register(adapter: AuthProviderAdapter): void;
  get(id: string): AuthProviderAdapter | undefined;
  list(): readonly AuthProviderAdapter[];
  listConfigured(): readonly AuthProviderAdapter[];
}
