export const ACCOUNT_SECTION_PROFILE = 'profile';
export const ACCOUNT_SECTION_NOTIFICATIONS = 'notifications';
export const ACCOUNT_SECTION_DISCOVER = 'discover';
export const ACCOUNT_SECTION_MUSIC = 'music';
export const ACCOUNT_SECTION_EREADERS = 'ereaders';
export const ACCOUNT_SECTION_DISPLAY = 'display';
export const ACCOUNT_SECTION_SECURITY = 'security';

const BUILTIN_IDS = new Set<string>([
  ACCOUNT_SECTION_PROFILE,
  ACCOUNT_SECTION_NOTIFICATIONS,
  ACCOUNT_SECTION_DISCOVER,
  ACCOUNT_SECTION_MUSIC,
  ACCOUNT_SECTION_EREADERS,
  ACCOUNT_SECTION_DISPLAY,
  ACCOUNT_SECTION_SECURITY,
]);

const extraIds = new Set<string>();

/** Tracks an extra section registered on the default account registry without pulling in its views. */
export function trackDefaultAccountSectionId(id: string): () => void {
  if (BUILTIN_IDS.has(id)) return () => undefined;
  extraIds.add(id);
  return () => {
    extraIds.delete(id);
  };
}

/** True when `id` is a built-in account section or one registered on the default registry. */
export function hasAccountSectionId(id: string): boolean {
  return BUILTIN_IDS.has(id) || extraIds.has(id);
}
