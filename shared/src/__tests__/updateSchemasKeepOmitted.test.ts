import { describe, expect, it } from 'vitest';
import {
  UpdateDonationLinkRequestSchema,
  UpdateServiceRequestSchema,
  UpdateUpgradeGoalRequestSchema,
  UpdateUserPreferencesRequestSchema,
} from '../index.js';

describe('update request schemas leave omitted keys absent', () => {
  it('service update does not inject create defaults', () => {
    expect(UpdateServiceRequestSchema.parse({ name: 'Plex' })).toEqual({ name: 'Plex' });
  });
  it('donation link update does not inject create defaults', () => {
    expect(UpdateDonationLinkRequestSchema.parse({ label: 'Tip' })).toEqual({ label: 'Tip' });
  });
  it('upgrade goal update does not inject create defaults', () => {
    expect(UpdateUpgradeGoalRequestSchema.parse({ title: 'Disk' })).toEqual({ title: 'Disk' });
  });
  it('preferences update does not inject notification defaults and still rejects empty', () => {
    expect(UpdateUserPreferencesRequestSchema.parse({ density: 'compact' })).toEqual({
      density: 'compact',
    });
    expect(UpdateUserPreferencesRequestSchema.safeParse({}).success).toBe(false);
  });
});
