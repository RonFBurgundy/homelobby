import { Compass, Gauge, Image, Mail, Palette, Plug, SlidersHorizontal, Sparkles, ToggleRight, Users } from 'lucide-react';
import { isFeatureMet } from '../features/availability';
import { AdminOnboardingSection } from '../components/views/AdminOnboardingSection';
import { AdminThemeSection } from '../components/views/AdminThemeSection';
import { BrandingSection } from './BrandingSection';
import { ConnectionsSection } from './ConnectionsSection';
import { FeatureAccessSection } from './FeatureAccessSection';
import { FeaturesSection } from './FeaturesSection';
import { GeneralSection } from './GeneralSection';
import { LaunchpadSection } from './LaunchpadSection';
import { NotificationDefaultsSection } from './NotificationDefaultsSection';
import { QuotasSection } from './QuotasSection';
import type { SettingsSectionDef, SettingsSectionRegistry } from './types';

export const SETTINGS_SECTION_GENERAL = 'general';
export const SETTINGS_SECTION_NOTIFICATIONS = 'notifications';
export const SETTINGS_SECTION_CONNECTIONS = 'connections';
export const SETTINGS_SECTION_FEATURES = 'features';
export const SETTINGS_SECTION_FEATURE_ACCESS = 'feature-access';
export const SETTINGS_SECTION_QUOTAS = 'quotas';
export const SETTINGS_SECTION_LAUNCHPAD = 'launchpad';
export const SETTINGS_SECTION_ONBOARDING = 'onboarding';
export const SETTINGS_SECTION_BRANDING = 'branding';
export const SETTINGS_SECTION_BRANDING_UPLOADS = 'branding-uploads';

export function createSettingsSectionRegistry(): SettingsSectionRegistry {
  const defs: SettingsSectionDef[] = [];
  return {
    register(def): () => void {
      if (defs.some((d) => d.id === def.id)) {
        throw new Error(`Settings section already registered: ${def.id}`);
      }
      defs.push(def);
      return () => {
        const at = defs.indexOf(def);
        if (at !== -1) defs.splice(at, 1);
      };
    },
    list: (available) =>
      defs.filter((d) => isFeatureMet(d, available)).sort((a, b) => a.order - b.order),
    get: (id) => defs.find((d) => d.id === id),
    ids: () => defs.map((d) => d.id),
  };
}

let defaultSections: SettingsSectionRegistry | null = null;

/** The app-wide registry the Settings page renders from. Register extra sections at startup. */
export function getDefaultSettingsSections(): SettingsSectionRegistry {
  defaultSections ??= createDefaultSettingsSections();
  return defaultSections;
}

/** Registry with every built-in settings section. */
export function createDefaultSettingsSections(): SettingsSectionRegistry {
  const registry = createSettingsSectionRegistry();
  registry.register({
    id: SETTINGS_SECTION_GENERAL,
    label: 'General',
    description: 'Name and opening page.',
    icon: SlidersHorizontal,
    order: 5,
    render: ({ csrfToken, availableFeatures, onAppInfoChanged }) => (
      <GeneralSection
        csrfToken={csrfToken}
        availableFeatures={availableFeatures}
        onAppInfoChanged={onAppInfoChanged}
      />
    ),
  });
  registry.register({
    id: SETTINGS_SECTION_CONNECTIONS,
    label: 'Connections',
    description: 'Which services are set up and which settings are missing.',
    icon: Plug,
    order: 10,
    render: () => <ConnectionsSection />,
  });
  registry.register({
    id: SETTINGS_SECTION_FEATURES,
    label: 'Features',
    description: 'Switch set-up features on or off for everyone.',
    icon: ToggleRight,
    order: 15,
    render: ({ csrfToken, onFeaturesChanged, openSection }) => (
      <FeaturesSection
        csrfToken={csrfToken}
        onFeaturesChanged={onFeaturesChanged}
        openSection={openSection}
      />
    ),
  });
  registry.register({
    id: SETTINGS_SECTION_FEATURE_ACCESS,
    label: 'Feature access',
    description: 'Deny features to individual users.',
    icon: Users,
    order: 16,
    render: ({ csrfToken }) => <FeatureAccessSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_QUOTAS,
    label: 'Request limits',
    description: 'How many requests each user can make.',
    icon: Gauge,
    order: 17,
    render: ({ csrfToken }) => <QuotasSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_NOTIFICATIONS,
    label: 'Notifications',
    description: 'Which notifications are emailed by default.',
    icon: Mail,
    order: 18,
    render: ({ csrfToken }) => <NotificationDefaultsSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_LAUNCHPAD,
    label: 'Launchpad',
    description: 'Cards shown on the Services launchpad.',
    icon: Compass,
    order: 20,
    render: ({ csrfToken, userId }) => <LaunchpadSection csrfToken={csrfToken} userId={userId} />,
  });
  registry.register({
    id: SETTINGS_SECTION_ONBOARDING,
    label: 'Welcome cards',
    description: 'Onboarding cards shown to new users.',
    icon: Sparkles,
    order: 30,
    render: ({ csrfToken }) => <AdminOnboardingSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_BRANDING,
    label: 'Branding',
    description: 'Theme and look of this Home Lobby.',
    icon: Palette,
    order: 40,
    render: ({ csrfToken }) => <AdminThemeSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_BRANDING_UPLOADS,
    label: 'Logo & login art',
    description: 'Replace the sign-in logo and background art.',
    icon: Image,
    order: 41,
    render: ({ csrfToken, onAppInfoChanged }) => (
      <BrandingSection csrfToken={csrfToken} onAppInfoChanged={onAppInfoChanged} />
    ),
  });
  return registry;
}
