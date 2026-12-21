import type Database from 'better-sqlite3';
import type { AuthUser, OnboardingAction, OnboardingExtraLink } from '@homelobby/shared';
import type { FeatureScoped } from '../features/visibility.js';
import type { BookLibraryProvider, MusicRequestProvider } from '../../providers/index.js';

export interface OnboardingProviders {
  readonly trackseerr?: MusicRequestProvider;
  readonly bookLibrary?: BookLibraryProvider;
}

export interface OnboardingContext {
  readonly user: AuthUser;
  readonly db: Database.Database;
  readonly providers: OnboardingProviders;
  /** Aborted when a check exceeds its time budget; pass to upstream calls so they are cancelled. */
  readonly signal?: AbortSignal;
}

/**
 * A built-in onboarding card an integration registers in code. Admins can only
 * toggle templates and override their copy; they cannot author new ones.
 */
export interface OnboardingTemplate extends FeatureScoped {
  /** Slug, unique, e.g. "trackseerr.discover-picks". */
  readonly id: string;
  readonly serviceSlug: string;
  /** Where the card may appear, e.g. ['discover', 'discover:music']. */
  readonly placements: readonly string[];
  readonly defaultTitle: string;
  /** Limited markdown (see markdown.ts). */
  readonly defaultBody: string;
  readonly actionLabel: string;
  readonly action: OnboardingAction;
  readonly extraLinks?: readonly OnboardingExtraLink[];
  readonly enabledByDefault: boolean;
  /** E.g. the integration is configured. Absent means always applicable. */
  isApplicable?(ctx: OnboardingContext): Promise<boolean> | boolean;
  /** True hides the card because the user already did the thing. */
  isComplete?(ctx: OnboardingContext): Promise<boolean> | boolean;
  /** Side effect to run when the user dismisses the card. */
  onDismiss?(ctx: OnboardingContext): Promise<void> | void;
}

export interface OnboardingRegistry {
  register(template: OnboardingTemplate): void;
  list(): readonly OnboardingTemplate[];
  get(id: string): OnboardingTemplate | undefined;
}

export interface OnboardingLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}
