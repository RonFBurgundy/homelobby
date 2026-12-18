import { FEATURE_IDS } from '@homelobby/shared';
import type { NotificationSourceDefinition } from './types.js';

export const seerrNotificationSource: NotificationSourceDefinition = {
  source: 'seerr',
  label: 'Movies & TV',
  emailByDefault: false,
  featureIds: [FEATURE_IDS.moviesTv],
};
