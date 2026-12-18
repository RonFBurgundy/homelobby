import { FEATURE_IDS } from '@homelobby/shared';

/** Every built-in feature available: what a fully configured server reports. */
export const ALL_FEATURES: ReadonlySet<string> = new Set(Object.values(FEATURE_IDS));
