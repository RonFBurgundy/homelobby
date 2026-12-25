import { SlidersHorizontal } from 'lucide-react';
import { hasSettingsSectionId } from '../../settings/sectionIds';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const SettingsView = lazyPageView('settings', () =>
  import('../../components/views/SettingsView').then((m) => ({ default: m.SettingsView })),
);


export const settingsPage: PageDef = {
  id: 'settings',
  label: 'Settings',
  description: 'Launchpad, branding & server options',
  group: 'homelab',
  icon: SlidersHorizontal,
  order: 110,
  adminOnly: true,
  resolveSection: (raw) => (hasSettingsSectionId(raw) ? raw : undefined),
  render: (ctx) => (
    <SettingsView
      availableFeatures={ctx.availableFeatures}
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      initialSection={ctx.section}
      onFeaturesChanged={ctx.refreshFeatures}
      onAppInfoChanged={ctx.refreshAppInfo}
    />
  ),
};
