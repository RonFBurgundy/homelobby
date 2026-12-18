import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { FeatureRequirement } from '../features/availability';

export interface SettingsSectionRenderProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
}

export interface SettingsSectionDef extends FeatureRequirement {
  /** Deep-link id: `settings:<id>`. */
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIcon;
  /** Ascending sort key for the tab strip. */
  readonly order: number;
  readonly render: (props: SettingsSectionRenderProps) => ReactNode;
}

export interface SettingsSectionRegistry {
  register(def: SettingsSectionDef): void;
  /** Sections whose feature requirement is met, sorted by `order`. */
  list(available: ReadonlySet<string>): readonly SettingsSectionDef[];
  get(id: string): SettingsSectionDef | undefined;
  ids(): readonly string[];
}
