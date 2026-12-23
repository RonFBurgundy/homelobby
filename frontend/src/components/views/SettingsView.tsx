import { useEffect, useId, useState } from 'react';
import { Search } from 'lucide-react';
import {
  getDefaultSettingsSections,
  type SettingsSectionDef,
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
  /** Optional initial search filter (useful for deep links and tests). */
  readonly initialQuery?: string;
  /** Called after an admin change that alters which features are available. */
  readonly onFeaturesChanged?: () => void;
  /** Called after the app name or opening page changes. */
  readonly onAppInfoChanged?: () => void;
  /** Override the section registry (tests register extra sections). */
  readonly sections?: SettingsSectionRegistry;
}

/** Filters settings sections by case-insensitive substring match against label or description. */
export function filterSettingsSections(
  sections: readonly SettingsSectionDef[],
  query: string,
): readonly SettingsSectionDef[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return sections;
  return sections.filter(
    (def) =>
      def.label.toLowerCase().includes(needle) ||
      def.description.toLowerCase().includes(needle),
  );
}

function noop(): void {}

export function SettingsView({
  csrfToken,
  userId,
  availableFeatures,
  initialSection,
  initialQuery = '',
  onFeaturesChanged = noop,
  onAppInfoChanged = noop,
  sections = getDefaultSettingsSections(),
}: SettingsViewProps): JSX.Element {
  // No initial section opens the first visible one.
  const [section, setSection] = useState<SettingsSection | undefined>(initialSection);
  const [query, setQuery] = useState<string>(initialQuery);
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(() => new Set());
  const searchId = useId();

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const candidateSections = sections.list(availableFeatures);

  useEffect(() => {
    const checkable = candidateSections.filter((def) => def.checkVisible !== undefined);
    if (checkable.length === 0) {
      setHiddenIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    let cancelled = false;
    void Promise.all(
      checkable.map(async (def) => {
        try {
          const visible = await def.checkVisible?.();
          return { id: def.id, visible: visible !== false };
        } catch {
          return { id: def.id, visible: true };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const nextHidden = new Set<string>();
      for (const item of results) {
        if (!item.visible) nextHidden.add(item.id);
      }
      setHiddenIds(nextHidden);
    });
    return () => {
      cancelled = true;
    };
  }, [sections, availableFeatures]);

  const visibleSections = candidateSections.filter((def) => !hiddenIds.has(def.id));
  const filteredSections = filterSettingsSections(visibleSections, query);
  // An unknown or hidden section opens the first matching visible one.
  const activeDef = filteredSections.find((def) => def.id === section) ?? filteredSections[0];

  const searchControl = (
    <div className="relative w-full sm:w-64">
      <label htmlFor={searchId} className="sr-only">
        Search settings
      </label>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
        aria-hidden="true"
      />
      <input
        id={searchId}
        name="settings-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search settings..."
        className="h-8 w-full rounded-[3px] border border-line bg-surface pl-8 pr-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
      />
    </div>
  );

  const nav = (
    <ViewToolbar
      left={
        <div className="flex w-full flex-col gap-2 lg:w-auto">
          {searchControl}
          <div
            className="tape-transport-bay flex flex-wrap items-center gap-1 lg:hidden"
            role="tablist"
            aria-label="Settings sections"
          >
            {filteredSections.length > 0 ? (
              filteredSections.map((tab) => {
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
              })
            ) : (
              <span className="px-2 py-1 text-xs text-ink-muted">No matching sections.</span>
            )}
          </div>
        </div>
      }
      className="pt-2"
    />
  );

  return (
    <PageFrame nav={nav} ariaLabel="Settings">
      <div className="pb-6 lg:flex lg:items-start lg:gap-6">
        <nav
          aria-label="Settings sections"
          className="hidden lg:sticky lg:top-0 lg:flex lg:w-56 lg:shrink-0 lg:flex-col lg:gap-2 lg:pt-2"
        >
          <div className="tape-transport-bay flex flex-col gap-1">
            {filteredSections.length > 0 ? (
              filteredSections.map((tab) => {
                const Icon = tab.icon;
                const isSelected = activeDef?.id === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={isSelected ? 'page' : undefined}
                    data-active={isSelected ? 'true' : 'false'}
                    title={tab.description}
                    onClick={() => setSection(tab.id)}
                    className="tape-deck-btn relative flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink-secondary"
                  >
                    {isSelected && <span className="tape-deck-indicator" aria-hidden="true" />}
                    <Icon className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })
            ) : (
              <span className="px-2 py-1.5 text-xs text-ink-muted">No matching sections.</span>
            )}
          </div>
        </nav>

        <div className="min-w-0 flex-1 space-y-4 lg:pt-2">
          {activeDef ? (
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
          ) : (
            <p className="rounded-[4px] border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
              No settings sections match &ldquo;{query.trim()}&rdquo;.
            </p>
          )}
        </div>
      </div>
    </PageFrame>
  );
}
