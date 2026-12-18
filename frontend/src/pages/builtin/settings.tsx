import { SlidersHorizontal } from 'lucide-react';
import { createDefaultSettingsSections } from '../../settings';
import { SettingsView } from '../../components/views';
import type { PageDef } from '../types';

const SECTION_IDS: ReadonlyArray<string> = createDefaultSettingsSections().ids();

export const settingsPage: PageDef = {
  id: 'settings',
  label: 'Settings',
  description: 'Launchpad, branding & server options',
  group: 'homelab',
  icon: SlidersHorizontal,
  order: 110,
  adminOnly: true,
  resolveSection: (raw) => SECTION_IDS.find((id) => id === raw),
  render: (ctx) => (
    <SettingsView
      availableFeatures={ctx.availableFeatures}
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      initialSection={ctx.section}
      onFeaturesChanged={ctx.refreshFeatures}
    />
  ),
};
