import { FEATURE_IDS } from '@homelobby/shared';
import type { NotificationSourceDefinition } from './types.js';

export const ombiNotificationSource: NotificationSourceDefinition = {
  source: 'ombi',
  label: 'Movies & TV (Ombi)',
  emailByDefault: false,
  featureIds: [FEATURE_IDS.moviesTv],
};
