import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { FeatureRequirement } from '../features/availability';

export interface SettingsSectionRenderProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Call after a change that alters which features are available, so menus update at once. */
  readonly onFeaturesChanged: () => void;
  /** Call after the app name or opening page changes, so the header and tab title update at once. */
  readonly onAppInfoChanged: () => void;
  /** Feature ids the server has configured. */
  readonly availableFeatures: ReadonlySet<string>;
  /** Switch to another settings section by id. */
  readonly openSection: (id: string) => void;
}

export interface SettingsSectionDef extends FeatureRequirement {
  /** Deep-link id: `settings:<id>`. */
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIcon;
  /** Ascending sort key for the tab strip. */
  readonly order: number;
  /** Optional async visibility check; resolving to `false` hides the section from the Settings navigation. */
  readonly checkVisible?: () => Promise<boolean>;
  readonly render: (props: SettingsSectionRenderProps) => ReactNode;
}

export interface SettingsSectionRegistry {
  /** Throws on a duplicate id. Returns an unregister function. */
  register(def: SettingsSectionDef): () => void;
  /** Sections whose feature requirement is met, sorted by `order`. */
  list(available: ReadonlySet<string>): readonly SettingsSectionDef[];
  get(id: string): SettingsSectionDef | undefined;
  ids(): readonly string[];
}
