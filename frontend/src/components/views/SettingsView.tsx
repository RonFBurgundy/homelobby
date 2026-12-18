import { useEffect, useState } from 'react';
import {
  SETTINGS_SECTION_LAUNCHPAD,
  createDefaultSettingsSections,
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
  /** Override the section registry (tests register extra sections). */
  readonly sections?: SettingsSectionRegistry;
}

const DEFAULT_SECTIONS = createDefaultSettingsSections();

export function SettingsView({
  csrfToken,
  userId,
  availableFeatures,
  initialSection = SETTINGS_SECTION_LAUNCHPAD,
  sections = DEFAULT_SECTIONS,
}: SettingsViewProps): JSX.Element {
  const [section, setSection] = useState<SettingsSection>(initialSection);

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
            <header>
              <h2 className="text-sm font-semibold text-ink-primary">{activeDef.label}</h2>
              <p className="mt-0.5 text-xs text-ink-secondary">{activeDef.description}</p>
            </header>
            {activeDef.render({ csrfToken, userId })}
          </>
        )}
      </div>
    </PageFrame>
  );
}
