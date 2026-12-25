import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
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
import { TabStrip, useToast } from '../ui';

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
  const toast = useToast();

  useEffect(() => {
    if (account.successMessage) {
      toast.success(account.successMessage);
      account.clearFeedback();
    }
  }, [account.successMessage, account.clearFeedback, toast]);

  useEffect(() => {
    if (account.actionError) {
      toast.error(account.actionError);
      account.clearFeedback();
    }
  }, [account.actionError, account.clearFeedback, toast]);

  const visibleSections = sections.list(account.summary, availableFeatures);
  // A deep link to a hidden section opens Profile.
  const activeDef =
    visibleSections.find((def) => def.id === section) ??
    visibleSections.find((def) => def.id === ACCOUNT_SECTION_PROFILE);
  const activeId = activeDef?.id ?? section;

  const nav = (
    <div className="flex shrink-0 items-center border-b border-line-subtle pt-2 pb-2.5">
      <TabStrip
        items={visibleSections.map((tab) => ({
          id: tab.id,
          label: tab.label,
          icon: tab.icon,
        }))}
        activeId={activeId}
        onSelect={(id) => {
          setSection(id);
          account.clearFeedback();
        }}
        ariaLabel="Account sections"
        trailing={
          <button
            type="button"
            onClick={() => void account.reload()}
            disabled={account.loading}
            aria-label="Refresh account"
            title="Refresh account"
            className="tape-deck-btn inline-flex h-8 w-8 shrink-0 items-center justify-center p-0 text-amber disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${account.loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        }
      />
    </div>
  );

  return (
    <PageFrame nav={nav} ariaLabel="Account settings">
      <div className="space-y-4 pb-6">
        {account.error && (
          <div
            role="alert"
            className="rounded-card border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {account.error}
          </div>
        )}

        {!activeDef ? null : !activeDef.standalone && account.loading && !account.summary ? (
          <div className="rounded-card border border-line-subtle bg-card p-6 text-xs text-ink-secondary">
            Loading account settings…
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
