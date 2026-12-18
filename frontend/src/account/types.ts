import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AccountSummaryResponse } from '@homelobby/shared';
import type { UseAccountResult } from '../hooks';

export interface AccountSectionRenderProps {
  readonly summary: AccountSummaryResponse | null;
  readonly account: UseAccountResult;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly onOpenGuides?: () => void;
}

export interface AccountSectionDef {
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
  register(def: AccountSectionDef): void;
  /** Visible sections for the summary, sorted by `order`. */
  list(summary: AccountSummaryResponse | null): readonly AccountSectionDef[];
  get(id: string): AccountSectionDef | undefined;
  ids(): readonly string[];
}
