import {
  ArrowLeftRight,
  KeyRound,
  LayoutGrid,
  Mail,
  Megaphone,
  Palette,
  Plug,
  Sparkles,
  ToggleRight,
  Users,
} from 'lucide-react';
import { isFeatureMet } from '../features/availability';
import { AdminOnboardingSection } from '../components/views/AdminOnboardingSection';
import { AdminThemeSection } from '../components/views/AdminThemeSection';
import { fetchAdminBookRouting } from '../services/bookRoutingApi';
import { AuthenticatorResetSection } from './AuthenticatorResetSection';
import { SignInSecuritySection } from './SignInSecuritySection';
import { AnnouncementsSection } from './AnnouncementsSection';
import { BookRoutingSection } from './BookRoutingSection';
import { hasBookRoutingChoice } from './bookRoutingFormState';
import { BrandingSection } from './BrandingSection';
import { ConnectionsSection } from './ConnectionsSection';
import { FeatureAccessSection } from './FeatureAccessSection';
import { FeaturesSection } from './FeaturesSection';
import { LaunchpadSection } from './LaunchpadSection';
import { NotificationDefaultsSection } from './NotificationDefaultsSection';
import { QuotasSection } from './QuotasSection';
import { SignInSection } from './SignInSection';
import { SiteIdentitySection } from './SiteIdentitySection';
import {
  SETTINGS_SECTION_ANNOUNCEMENTS,
  SETTINGS_SECTION_BOOK_ROUTING,
  SETTINGS_SECTION_BRANDING,
  SETTINGS_SECTION_CONNECTIONS,
  SETTINGS_SECTION_FEATURES,
  SETTINGS_SECTION_GENERAL,
  SETTINGS_SECTION_NOTIFICATIONS,
  SETTINGS_SECTION_SIGNIN,
  SETTINGS_SECTION_USERS,
  SETTINGS_SECTION_WELCOME_CARDS,
  trackDefaultSettingsSectionId,
} from './sectionIds';
import type { SettingsSectionDef, SettingsSectionRegistry } from './types';

export {
  SETTINGS_SECTION_ANNOUNCEMENTS,
  SETTINGS_SECTION_BOOK_ROUTING,
  SETTINGS_SECTION_BRANDING,
  SETTINGS_SECTION_CONNECTIONS,
  SETTINGS_SECTION_FEATURES,
  SETTINGS_SECTION_GENERAL,
  SETTINGS_SECTION_NOTIFICATIONS,
  SETTINGS_SECTION_SIGNIN,
  SETTINGS_SECTION_USERS,
  SETTINGS_SECTION_WELCOME_CARDS,
};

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
  if (defaultSections === null) {
    const base = createDefaultSettingsSections();
    defaultSections = {
      ...base,
      register(def): () => void {
        const releaseBase = base.register(def);
        const releaseId = trackDefaultSettingsSectionId(def.id);
        return () => {
          releaseId();
          releaseBase();
        };
      },
    };
  }
  return defaultSections;
}

/** Registry with every built-in settings section. */
export function createDefaultSettingsSections(): SettingsSectionRegistry {
  const registry = createSettingsSectionRegistry();
  registry.register({
    id: SETTINGS_SECTION_GENERAL,
    label: 'Launchpad',
    description: 'Service cards on the launchpad.',
    icon: LayoutGrid,
    order: 5,
    render: ({ csrfToken, userId }) => <LaunchpadSection csrfToken={csrfToken} userId={userId} />,
  });
  registry.register({
    id: SETTINGS_SECTION_WELCOME_CARDS,
    label: 'Welcome cards',
    description: 'Cards shown to people until they act on or dismiss them.',
    icon: Sparkles,
    order: 6,
    render: ({ csrfToken }) => <AdminOnboardingSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_CONNECTIONS,
    label: 'Connections',
    description: 'Which services are set up and which settings are missing.',
    icon: Plug,
    order: 10,
    render: ({ csrfToken }) => <ConnectionsSection csrfToken={csrfToken} />,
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
    id: SETTINGS_SECTION_USERS,
    label: 'Users',
    description: 'Members, feature access, and request limits.',
    icon: Users,
    order: 16,
    render: ({ csrfToken }) => (
      <>
        <FeatureAccessSection csrfToken={csrfToken} />
        <QuotasSection csrfToken={csrfToken} />
        <AuthenticatorResetSection csrfToken={csrfToken} />
      </>
    ),
  });
  registry.register({
    id: SETTINGS_SECTION_BOOK_ROUTING,
    label: 'Request routing',
    description: 'Choose which service handles ebook and audiobook requests.',
    icon: ArrowLeftRight,
    order: 16.5,
    requiresAnyFeature: ['books', 'audiobooks'],
    checkVisible: async () => hasBookRoutingChoice(await fetchAdminBookRouting()),
    render: ({ csrfToken }) => <BookRoutingSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_SIGNIN,
    label: 'Sign-in',
    description: 'How people sign in: OpenID Connect.',
    icon: KeyRound,
    order: 17,
    render: ({ csrfToken }) => (
      <>
        <SignInSecuritySection csrfToken={csrfToken} />
        <SignInSection csrfToken={csrfToken} />
      </>
    ),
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
    id: SETTINGS_SECTION_ANNOUNCEMENTS,
    label: 'Announcements',
    description: 'Messages shown to everyone on Discover.',
    icon: Megaphone,
    order: 19,
    render: ({ csrfToken }) => <AnnouncementsSection csrfToken={csrfToken} />,
  });
  registry.register({
    id: SETTINGS_SECTION_BRANDING,
    label: 'Branding',
    description: 'Theme, logo, and site identity.',
    icon: Palette,
    order: 40,
    render: ({ csrfToken, availableFeatures, onAppInfoChanged }) => (
      <>
        <AdminThemeSection csrfToken={csrfToken} />
        <SiteIdentitySection
          csrfToken={csrfToken}
          availableFeatures={availableFeatures}
          onAppInfoChanged={onAppInfoChanged}
        />
        <BrandingSection csrfToken={csrfToken} onAppInfoChanged={onAppInfoChanged} />
      </>
    ),
  });
  return registry;
}
