import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AccountSummaryResponse } from '@homelobby/shared';
import type { FeatureRequirement } from '../features/availability';
import type { UseAccountResult } from '../hooks';
import type { AccountPanelRegistry } from './panels';

export interface AccountSectionRenderProps {
  readonly summary: AccountSummaryResponse | null;
  readonly account: UseAccountResult;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Feature ids the server has available; panels and sections needing others are hidden. */
  readonly availableFeatures: ReadonlySet<string>;
  /** Per-integration panels the Profile and Notifications sections render. */
  readonly panels: AccountPanelRegistry;
  readonly onOpenGuides?: () => void;
  readonly onSignOut?: () => void;
}

export interface AccountSectionDef extends FeatureRequirement {
  /** Deep-link id: `account:<id>`. */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Ascending sort key for the tab strip. */
  readonly order: number;
  /** When true the section renders without waiting for the account summary. */
  readonly standalone?: boolean;
  readonly isVisible?: (summary: AccountSummaryResponse | null) => boolean;
  readonly render: (props: AccountSectionRenderProps) => ReactNode;
}

export interface AccountSectionRegistry {
  /** Throws on a duplicate id. Returns an unregister function. */
  register(def: AccountSectionDef): () => void;
  /** Sections visible for the summary whose feature requirement is met, sorted by `order`. */
  list(
    summary: AccountSummaryResponse | null,
    available: ReadonlySet<string>,
  ): readonly AccountSectionDef[];
  get(id: string): AccountSectionDef | undefined;
  ids(): readonly string[];
}
