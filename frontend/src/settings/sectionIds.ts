export const SETTINGS_SECTION_GENERAL = 'general';
export const SETTINGS_SECTION_WELCOME_CARDS = 'welcome-cards';
export const SETTINGS_SECTION_CONNECTIONS = 'connections';
export const SETTINGS_SECTION_FEATURES = 'features';
export const SETTINGS_SECTION_USERS = 'users';
export const SETTINGS_SECTION_BOOK_ROUTING = 'book-routing';
export const SETTINGS_SECTION_SIGNIN = 'signin';
export const SETTINGS_SECTION_NOTIFICATIONS = 'notifications';
export const SETTINGS_SECTION_BRANDING = 'branding';
export const SETTINGS_SECTION_ANNOUNCEMENTS = 'announcements';

const BUILTIN_IDS = new Set<string>([
  SETTINGS_SECTION_GENERAL,
  SETTINGS_SECTION_WELCOME_CARDS,
  SETTINGS_SECTION_CONNECTIONS,
  SETTINGS_SECTION_FEATURES,
  SETTINGS_SECTION_USERS,
  SETTINGS_SECTION_BOOK_ROUTING,
  SETTINGS_SECTION_SIGNIN,
  SETTINGS_SECTION_NOTIFICATIONS,
  SETTINGS_SECTION_BRANDING,
  SETTINGS_SECTION_ANNOUNCEMENTS,
]);

const extraIds = new Set<string>();

/** Tracks an extra section registered on the default settings registry without pulling in its views. */
export function trackDefaultSettingsSectionId(id: string): () => void {
  if (BUILTIN_IDS.has(id)) return () => undefined;
  extraIds.add(id);
  return () => {
    extraIds.delete(id);
  };
}

/** True when `id` is a built-in settings section or one registered on the default registry. */
export function hasSettingsSectionId(id: string): boolean {
  return BUILTIN_IDS.has(id) || extraIds.has(id);
}
