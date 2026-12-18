import { useEffect, useState } from 'react';
import {
  getDefaultSettingsSections,
  type SettingsSectionRegistry,
} from '../../settings';
import { PageFrame } from '../layout';
import { ViewToolbar } from '../ui';

/** Section id; the built-in ids are exported from `../../settings`. */
export type SettingsSection = string;

export interface SettingsViewProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Feature ids the server has configured; sections needing others are hidden. */
  readonly availableFeatures: ReadonlySet<string>;
  readonly initialSection?: SettingsSection;
  /** Called after an admin change that alters which features are available. */
  readonly onFeaturesChanged?: () => void;
  /** Called after the app name or opening page changes. */
  readonly onAppInfoChanged?: () => void;
  /** Override the section registry (tests register extra sections). */
  readonly sections?: SettingsSectionRegistry;
}


function noop(): void {}

export function SettingsView({
  csrfToken,
  userId,
  availableFeatures,
  initialSection,
  onFeaturesChanged = noop,
  onAppInfoChanged = noop,
  sections = getDefaultSettingsSections(),
}: SettingsViewProps): JSX.Element {
  // No initial section opens the first visible one.
  const [section, setSection] = useState<SettingsSection | undefined>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const visibleSections = sections.list(availableFeatures);
  // An unknown or hidden section opens the first visible one.
  const activeDef = visibleSections.find((def) => def.id === section) ?? visibleSections[0];

  const nav = (
    <ViewToolbar
      left={
        <div className="tape-transport-bay flex flex-wrap items-center gap-1" role="tablist" aria-label="Settings sections">
          {visibleSections.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeDef?.id === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-active={isSelected ? 'true' : 'false'}
                title={tab.description}
                onClick={() => setSection(tab.id)}
                className="tape-deck-btn relative inline-flex h-8 items-center gap-1.5 whitespace-nowrap px-3 text-micro text-ink-secondary sm:text-xs"
              >
                {isSelected && <span className="tape-deck-indicator" aria-hidden="true" />}
                <Icon className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      }
      className="pt-2"
    />
  );

  return (
    <PageFrame nav={nav} ariaLabel="Settings">
      <div className="space-y-4 pb-6">
        {activeDef && (
          <>
            <h2 className="sr-only">{activeDef.label}</h2>
            {activeDef.render({
              csrfToken,
              userId,
              availableFeatures,
              onFeaturesChanged,
              onAppInfoChanged,
              openSection: setSection,
            })}
          </>
        )}
      </div>
    </PageFrame>
  );
}
