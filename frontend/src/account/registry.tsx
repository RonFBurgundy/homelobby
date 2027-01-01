import { Bell, BookOpen, Disc3, Globe, LayoutGrid, ShieldCheck, User } from 'lucide-react';
import { isFeatureMet } from '../features/availability';
import { ConnectedDisplayTab } from '../components/views/account/DisplayTab';
import { AccountPanels } from '../components/views/account/AccountPanels';
import { EreadersTab } from '../components/views/account/EreadersTab';
import { MusicConcertsTab } from '../components/views/account/MusicConcertsTab';
import { NotificationsTab } from '../components/views/account/NotificationsTab';
import { ConnectedSecurityTab } from '../components/views/account/SecurityTab';
import { ProfileTab } from '../components/views/account/ProfileTab';
import { FEATURE_IDS } from '@homelobby/shared';
import {
  ACCOUNT_SECTION_DISCOVER,
  ACCOUNT_SECTION_DISPLAY,
  ACCOUNT_SECTION_EREADERS,
  ACCOUNT_SECTION_MUSIC,
  ACCOUNT_SECTION_NOTIFICATIONS,
  ACCOUNT_SECTION_PROFILE,
  ACCOUNT_SECTION_SECURITY,
  trackDefaultAccountSectionId,
} from './sectionIds';
import type { AccountSectionDef, AccountSectionRegistry } from './types';

export {
  ACCOUNT_SECTION_DISCOVER,
  ACCOUNT_SECTION_DISPLAY,
  ACCOUNT_SECTION_EREADERS,
  ACCOUNT_SECTION_MUSIC,
  ACCOUNT_SECTION_NOTIFICATIONS,
  ACCOUNT_SECTION_PROFILE,
  ACCOUNT_SECTION_SECURITY,
};

export function createAccountSectionRegistry(): AccountSectionRegistry {
  const defs: AccountSectionDef[] = [];
  return {
    register(def): () => void {
      if (defs.some((d) => d.id === def.id)) {
        throw new Error(`Account section already registered: ${def.id}`);
      }
      defs.push(def);
      return () => {
        const at = defs.indexOf(def);
        if (at !== -1) defs.splice(at, 1);
      };
    },
    list: (summary, available) =>
      defs
        .filter((d) => isFeatureMet(d, available) && (d.isVisible ? d.isVisible(summary) : true))
        .sort((a, b) => a.order - b.order),
    get: (id) => defs.find((d) => d.id === id),
    ids: () => defs.map((d) => d.id),
  };
}

let defaultSections: AccountSectionRegistry | null = null;

/** The app-wide registry the Account page renders from. Register extra sections at startup. */
export function getDefaultAccountSections(): AccountSectionRegistry {
  if (defaultSections === null) {
    const base = createDefaultAccountSections();
    defaultSections = {
      ...base,
      register(def): () => void {
        const releaseBase = base.register(def);
        const releaseId = trackDefaultAccountSectionId(def.id);
        return () => {
          releaseId();
          releaseBase();
        };
      },
    };
  }
  return defaultSections;
}

/** Registry with every built-in account section. */
export function createDefaultAccountSections(): AccountSectionRegistry {
  const registry = createAccountSectionRegistry();
  registry.register({
    id: ACCOUNT_SECTION_PROFILE,
    label: 'Profile & Quotas',
    icon: User,
    order: 10,
    render: ({ summary, account, csrfToken, userId, availableFeatures, panels }) => (
      <ProfileTab
        summary={summary}
        panels={
          <AccountPanels
            registry={panels}
            placement="profile"
            available={availableFeatures}
            integrations={summary?.integrations ?? {}}
            csrfToken={csrfToken}
            userId={userId}
            reload={account.reload}
            notify={account.notify}
            updateIntegrationData={account.updateIntegrationData}
          />
        }
      />
    ),
  });
  registry.register({
    id: ACCOUNT_SECTION_NOTIFICATIONS,
    label: 'Notifications',
    icon: Bell,
    order: 20,
    render: ({ summary, account, csrfToken, userId, availableFeatures, panels }) => (
      <NotificationsTab
        csrfToken={csrfToken}
        panels={
          <AccountPanels
            registry={panels}
            placement="notifications"
            available={availableFeatures}
            integrations={summary?.integrations ?? {}}
            csrfToken={csrfToken}
            userId={userId}
            reload={account.reload}
            notify={account.notify}
            updateIntegrationData={account.updateIntegrationData}
          />
        }
      />
    ),
  });
  registry.register({
    id: ACCOUNT_SECTION_DISCOVER,
    label: 'Discover',
    icon: Globe,
    order: 25,
    render: ({ summary, account, csrfToken, userId, availableFeatures, panels }) => (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <AccountPanels
          registry={panels}
          placement="discover"
          available={availableFeatures}
          integrations={summary?.integrations ?? {}}
          csrfToken={csrfToken}
          userId={userId}
          reload={account.reload}
          notify={account.notify}
          updateIntegrationData={account.updateIntegrationData}
        />
      </div>
    ),
  });
  registry.register({
    id: ACCOUNT_SECTION_MUSIC,
    label: 'Music & Concerts',
    icon: Disc3,
    order: 30,
    requiresAnyFeature: [FEATURE_IDS.music],
    render: ({ summary, account, csrfToken, userId }) => (
      <MusicConcertsTab
        data={summary?.integrations.trackseerr}
        csrfToken={csrfToken}
        userId={userId}
        notify={account.notify}
        updateData={(next) => account.updateIntegrationData('trackseerr', next)}
      />
    ),
  });
  registry.register({
    id: ACCOUNT_SECTION_EREADERS,
    label: 'e-Readers',
    icon: BookOpen,
    order: 40,
    requiresAnyFeature: [FEATURE_IDS.ereaderDelivery],
    render: ({ account, onOpenGuides }) => (
      <EreadersTab
        devices={account.ereaderDevices}
        smtpConfigured={account.smtpConfigured}
        saving={account.saving}
        onAddDevice={account.addEreaderDevice}
        onUpdateDevice={account.updateEreaderDevice}
        onRemoveDevice={account.removeEreaderDevice}
        onOpenGuides={onOpenGuides}
      />
    ),
  });
  registry.register({
    id: ACCOUNT_SECTION_DISPLAY,
    label: 'Display',
    icon: LayoutGrid,
    order: 50,
    standalone: true,
    render: ({ csrfToken, userId }) => <ConnectedDisplayTab csrfToken={csrfToken} userId={userId} />,
  });
  registry.register({
    id: ACCOUNT_SECTION_SECURITY,
    label: 'Security',
    icon: ShieldCheck,
    order: 55,
    standalone: true,
    render: ({ csrfToken, onSignOut }) => (
      <ConnectedSecurityTab
        csrfToken={csrfToken}
        {...(onSignOut !== undefined ? { onSignOut } : {})}
      />
    ),
  });
  return registry;
}
