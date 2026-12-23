import { useEffect, useState } from 'react';
import {
  ACCOUNT_SECTION_EREADERS,
  ACCOUNT_SECTION_PROFILE,
  getDefaultAccountSections,
  type AccountSectionRegistry,
} from '../../account';
import { getDefaultAccountPanels } from '../../account/builtinPanels';
import type { AccountPanelRegistry } from '../../account/panels';
import { isFeatureMet } from '../../features';
import { useAccount } from '../../hooks';
import { PageFrame } from '../layout';
import { ViewToolbar } from '../ui';

/** Section id; the built-in ids are exported from `../../account`. */
export type AccountSection = string;

export interface AccountViewProps {
  readonly active: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Feature ids the server has configured; sections needing others are hidden. */
  readonly availableFeatures: ReadonlySet<string>;
  readonly initialSection?: AccountSection;
  readonly onOpenGuides?: () => void;
  readonly onSignOut?: () => void;
  /** Override the section registry (tests register extra sections). */
  readonly sections?: AccountSectionRegistry;
  /** Override the panel registry (tests register extra panels). */
  readonly panels?: AccountPanelRegistry;
}


export function AccountView({
  active,
  csrfToken,
  userId,
  availableFeatures,
  initialSection = ACCOUNT_SECTION_PROFILE,
  onOpenGuides,
  onSignOut,
  sections = getDefaultAccountSections(),
  panels = getDefaultAccountPanels(),
}: AccountViewProps): JSX.Element {
  const [section, setSection] = useState<AccountSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  // The e-reader settings feed only the e-reader section, so skip them while it is hidden.
  const ereadersDef = sections.get(ACCOUNT_SECTION_EREADERS);
  const loadEreaders = ereadersDef !== undefined && isFeatureMet(ereadersDef, availableFeatures);
  const account = useAccount(csrfToken, userId, active, { loadEreaders });

  const visibleSections = sections.list(account.summary, availableFeatures);
  // A deep link to a hidden section opens Profile.
  const activeDef =
    visibleSections.find((def) => def.id === section) ??
    visibleSections.find((def) => def.id === ACCOUNT_SECTION_PROFILE);
  const activeId = activeDef?.id ?? section;

  const nav = (
    <ViewToolbar
      left={
        <div className="tape-transport-bay flex flex-wrap items-center gap-1" role="tablist" aria-label="Account sections">
          {visibleSections.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeId === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-active={isSelected ? 'true' : 'false'}
                onClick={() => {
                  setSection(tab.id);
                  account.clearFeedback();
                }}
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
      onRefresh={() => void account.reload()}
      refreshing={account.loading}
      refreshLabel="Refresh account"
      className="pt-2"
    />
  );

  return (
    <PageFrame nav={nav} ariaLabel="Account Settings">
      <div className="space-y-4 pb-6">
        {account.error && (
          <div
            role="alert"
            className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {account.error}
          </div>
        )}
        {account.successMessage && (
          <div
            role="status"
            className="rounded-[4px] border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
          >
            {account.successMessage}
          </div>
        )}

        {!activeDef ? null : !activeDef.standalone && account.loading && !account.summary ? (
          <div className="rounded-[4px] border border-line-subtle bg-card p-6 text-xs text-ink-secondary">
            Loading account settings...
          </div>
        ) : (
          activeDef.render({
            summary: account.summary,
            account,
            csrfToken,
            userId,
            availableFeatures,
            panels,
            onOpenGuides,
            ...(onSignOut !== undefined ? { onSignOut } : {}),
          })
        )}
      </div>
    </PageFrame>
  );
}
