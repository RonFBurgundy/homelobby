import { FEATURE_IDS } from '@homelobby/shared';
import { AppriseTagsSection } from '../components/views/account/AppriseTagsSection';
import { SeerrDiscoveryPanel } from '../components/views/account/SeerrDiscoveryPanel';
import { SeerrNotificationsPanel } from '../components/views/account/SeerrNotificationsPanel';
import { TrackseerrNotificationsPanel } from '../components/views/account/TrackseerrNotificationsPanel';
import { TrackseerrStatusPanel } from '../components/views/account/TrackseerrStatusPanel';
import { createAccountPanelRegistry, type AccountPanelRegistry } from './panels';

let defaultPanels: AccountPanelRegistry | null = null;

/** The app-wide registry the Account page renders panels from. Register extra panels at startup. */
export function getDefaultAccountPanels(): AccountPanelRegistry {
  defaultPanels ??= createDefaultAccountPanels();
  return defaultPanels;
}

/** Registry with every built-in account panel. */
export function createDefaultAccountPanels(): AccountPanelRegistry {
  const registry = createAccountPanelRegistry();
  registry.register({
    id: 'apprise.tags',
    integration: 'apprise',
    placement: 'notifications',
    order: 5,
    standalone: true,
    render: ({ csrfToken }) => <AppriseTagsSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: 'seerr.notifications',
    integration: 'seerr',
    placement: 'notifications',
    order: 10,
    requiresAnyFeature: [FEATURE_IDS.moviesTv],
    render: (props) => <SeerrNotificationsPanel {...props} />,
  });
  registry.register({
    id: 'trackseerr.notifications',
    integration: 'trackseerr',
    placement: 'notifications',
    order: 20,
    requiresAnyFeature: [FEATURE_IDS.music],
    render: (props) => <TrackseerrNotificationsPanel {...props} />,
  });
  registry.register({
    id: 'seerr.discovery',
    integration: 'seerr',
    placement: 'discover',
    order: 10,
    requiresAnyFeature: [FEATURE_IDS.moviesTv],
    render: (props) => <SeerrDiscoveryPanel {...props} />,
  });
  registry.register({
    id: 'trackseerr.status',
    integration: 'trackseerr',
    placement: 'profile',
    order: 10,
    requiresAnyFeature: [FEATURE_IDS.music],
    render: (props) => <TrackseerrStatusPanel {...props} />,
  });
  return registry;
}
