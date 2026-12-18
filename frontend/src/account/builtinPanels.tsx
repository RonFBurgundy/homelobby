import { FEATURE_IDS } from '@homelobby/shared';
import { SeerrDiscoveryPanel } from '../components/views/account/SeerrDiscoveryPanel';
import { SeerrNotificationsPanel } from '../components/views/account/SeerrNotificationsPanel';
import { TrackseerrNotificationsPanel } from '../components/views/account/TrackseerrNotificationsPanel';
import { TrackseerrStatusPanel } from '../components/views/account/TrackseerrStatusPanel';
import { createAccountPanelRegistry, type AccountPanelRegistry } from './panels';

/** Registry with every built-in account panel. Add a new integration's panels here. */
export function createDefaultAccountPanels(): AccountPanelRegistry {
  const registry = createAccountPanelRegistry();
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
    placement: 'notifications',
    order: 30,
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
