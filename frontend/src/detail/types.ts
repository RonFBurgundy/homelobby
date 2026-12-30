import type { ReactNode } from 'react';
import type { RecentRequestItem } from '@homelobby/shared';

/** Points at one item an integration can show in a detail modal. */
export interface DetailRef {
  /** Provider slug, e.g. `seerr`. */
  readonly provider: string;
  /** Provider-specific kind, e.g. `movie` or `album`. */
  readonly kind: string;
  readonly id: string;
  /** Optional preloaded item (e.g. a BookItem); each provider narrows it itself. */
  readonly seed?: unknown;
  /** Item inside the detail to highlight, e.g. a reported track. */
  readonly focusId?: string;
}

/** Per-open extras supplied by whoever opens a detail. */
export interface DetailOpenExtras {
  /** Set when opened from a "Recently Requested" card. */
  readonly existingRequest?: RecentRequestItem;
  /** Shown as a "View request" action by providers that support it. */
  readonly onViewRequest?: () => void;
}

export interface DetailContext extends DetailOpenExtras {
  onClose(): void;
  /** Pushes another detail window onto the stack (e.g. a recommendation or person). */
  openDetail(ref: DetailRef, extras?: DetailOpenExtras): void;
  readonly csrfToken: string | null;
  onNavigate(target: string): void;
  readonly isAdmin: boolean;
}

/**
 * One integration's detail modal. `render` returns the provider's own modal, which
 * loads whatever data it needs. Register with a `DetailRegistry`.
 */
export interface DetailProvider {
  /** URL-safe slug, lowercase `[a-z0-9_-]`; unique across providers. */
  readonly id: string;
  canOpen(ref: DetailRef): boolean;
  render(ref: DetailRef, ctx: DetailContext): ReactNode;
}
