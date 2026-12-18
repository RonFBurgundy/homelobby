import { Bell, BookOpen, Disc3, LayoutGrid, User } from 'lucide-react';
import { isFeatureMet } from '../features/availability';
import { ConnectedDisplayTab } from '../components/views/account/DisplayTab';
import { DiscoveryPrefsFieldset } from '../components/views/account/DiscoveryPrefsFieldset';
import { EreadersTab } from '../components/views/account/EreadersTab';
import { MusicConcertsTab } from '../components/views/account/MusicConcertsTab';
import { NotificationsTab } from '../components/views/account/NotificationsTab';
import { ProfileTab } from '../components/views/account/ProfileTab';
import { FEATURE_IDS } from '@homelobby/shared';
import type { AccountSectionDef, AccountSectionRegistry } from './types';

export const ACCOUNT_SECTION_PROFILE = 'profile';
export const ACCOUNT_SECTION_NOTIFICATIONS = 'notifications';
export const ACCOUNT_SECTION_MUSIC = 'music';
export const ACCOUNT_SECTION_EREADERS = 'ereaders';
export const ACCOUNT_SECTION_DISPLAY = 'display';

export function createAccountSectionRegistry(): AccountSectionRegistry {
  const defs: AccountSectionDef[] = [];
  return {
    register(def): void {
      if (defs.some((d) => d.id === def.id)) {
        throw new Error(`Account section already registered: ${def.id}`);
      }
      defs.push(def);
    },
    list: (summary, available) =>
      defs
        .filter((d) => isFeatureMet(d, available) && (d.isVisible ? d.isVisible(summary) : true))
        .sort((a, b) => a.order - b.order),
    get: (id) => defs.find((d) => d.id === id),
    ids: () => defs.map((d) => d.id),
  };
}

/** Registry with every built-in account section. Add new sections here. */
export function createDefaultAccountSections(): AccountSectionRegistry {
  const registry = createAccountSectionRegistry();
  registry.register({
    id: ACCOUNT_SECTION_PROFILE,
    label: 'Profile & Quotas',
    icon: User,
    order: 10,
    render: ({ summary }) => <ProfileTab summary={summary} />,
  });
  registry.register({
    id: ACCOUNT_SECTION_NOTIFICATIONS,
    label: 'Notifications',
    icon: Bell,
    order: 20,
    render: ({ summary, account, csrfToken }) => (
      <>
        <NotificationsTab
          seerrConfigured={summary?.seerr.configured ?? false}
          seerrNotifications={summary?.seerr.notifications ?? null}
          trackseerrConfigured={summary?.trackseerr.configured ?? false}
          trackseerrRequiresAuth={summary?.trackseerr.requiresUserAuth ?? false}
          notificationPrefs={account.notificationPrefs}
          notificationPrefsRequiresAuth={account.notificationPrefsRequiresAuth}
          notificationChannels={account.notificationChannels}
          notificationChannelsRequiresAuth={account.notificationChannelsRequiresAuth}
          saving={account.saving}
          csrfToken={csrfToken}
          onSaveSeerr={account.saveSeerrNotifications}
          onSaveTrackseerrPrefs={account.saveTrackseerrNotificationPrefs}
          onAddChannel={account.addTrackseerrNotificationChannel}
          onRemoveChannel={account.removeTrackseerrNotificationChannel}
          onTestChannel={account.testNotificationChannel}
        />
        {(summary?.seerr.configured ?? false) && <DiscoveryPrefsFieldset csrfToken={csrfToken} />}
      </>
    ),
  });
  registry.register({
    id: ACCOUNT_SECTION_MUSIC,
    label: 'Music & Concerts',
    icon: Disc3,
    order: 30,
    requiresAnyFeature: [FEATURE_IDS.music],
    render: ({ summary, account, csrfToken }) => (
      <MusicConcertsTab
        configured={summary?.trackseerr.configured ?? false}
        requiresUserAuth={summary?.trackseerr.requiresUserAuth ?? false}
        scrobbles={summary?.trackseerr.scrobbles ?? null}
        location={summary?.trackseerr.location ?? null}
        csrfToken={csrfToken}
        saving={account.saving}
        onSaveScrobbles={account.saveTrackseerrScrobbles}
        onSaveLocation={account.saveTrackseerrLocation}
        onClearLocation={account.clearTrackseerrLocation}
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
  return registry;
}
