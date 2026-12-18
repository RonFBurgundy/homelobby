import { describe, expect, it, vi } from 'vitest';
import type {
  CreateDonationLinkRequest,
  CreateUpgradeGoalRequest,
  DonationLink,
  UpgradeGoal,
  UpgradesOverviewResponse,
} from '@homelobby/shared';
import {
  ApiError,
  createAdminDonationLink,
  createAdminUpgradeGoal,
  deleteAdminDonationLink,
  deleteAdminUpgradeGoal,
  fetchAdminUpgrades,
  fetchUpgradesOverview,
  updateAdminDonationLink,
  updateAdminUpgradeGoal,
} from '../index';

function createJsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

const sampleGoal: UpgradeGoal = {
  id: 1,
  title: '18TB Parity Drive',
  description: 'Expand array capacity with an 18TB parity drive.',
  targetCents: 35000,
  currentCents: 20000,
  status: 'funding',
  priority: 10,
  completedAt: null,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

const sampleDonationLink: DonationLink = {
  id: 1,
  label: 'Support on Ko-fi',
  provider: 'kofi',
  url: 'https://ko-fi.com/homelobby',
  description: 'Help cover hardware and power costs.',
  sortOrder: 10,
  enabled: true,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

const sampleOverview: UpgradesOverviewResponse = {
  goals: [sampleGoal],
  donationLinks: [sampleDonationLink],
};

describe('upgrades API client', () => {
  it('fetchUpgradesOverview parses UpgradesOverviewResponse with same-origin credentials', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sampleOverview));

    const overview = await fetchUpgradesOverview(mockFetch);

    expect(overview).toEqual(sampleOverview);
    expect(mockFetch).toHaveBeenCalledWith('/api/upgrades', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchAdminUpgrades parses UpgradesOverviewResponse with same-origin credentials', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sampleOverview));

    const overview = await fetchAdminUpgrades(mockFetch);

    expect(overview).toEqual(sampleOverview);
    expect(mockFetch).toHaveBeenCalledWith('/api/admin/upgrades', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('createAdminUpgradeGoal sends POST with X-CSRF-Token and parses { goal }', async () => {
    const payload: CreateUpgradeGoalRequest = {
      title: '18TB Parity Drive',
      description: 'Expand array capacity with an 18TB parity drive.',
      targetCents: 35000,
      currentCents: 20000,
      status: 'funding',
      priority: 10,
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ goal: sampleGoal }, 201, 'Created'),
    );

    const created = await createAdminUpgradeGoal(payload, 'csrf-goal-create', mockFetch);

    expect(created).toEqual(sampleGoal);
    expect(mockFetch).toHaveBeenCalledWith('/api/admin/upgrades/goals', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-goal-create',
      },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
    });
  });

  it('updateAdminUpgradeGoal sends PATCH with X-CSRF-Token and parses { goal }', async () => {
    const updatedGoal: UpgradeGoal = {
      ...sampleGoal,
      status: 'ordered',
      currentCents: 35000,
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ goal: updatedGoal }),
    );

    const updated = await updateAdminUpgradeGoal(
      1,
      { status: 'ordered', currentCents: 35000 },
      'csrf-goal-patch',
      mockFetch,
    );

    expect(updated).toEqual(updatedGoal);
    expect(mockFetch).toHaveBeenCalledWith('/api/admin/upgrades/goals/1', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-goal-patch',
      },
      body: JSON.stringify({ status: 'ordered', currentCents: 35000 }),
      credentials: 'same-origin',
    });
  });

  it('deleteAdminUpgradeGoal sends DELETE with X-CSRF-Token', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse({ ok: true }));

    await deleteAdminUpgradeGoal(1, 'csrf-goal-del', mockFetch);

    expect(mockFetch).toHaveBeenCalledWith('/api/admin/upgrades/goals/1', {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': 'csrf-goal-del',
      },
      credentials: 'same-origin',
    });
  });

  it('createAdminDonationLink sends POST with X-CSRF-Token and throws ApiError on 400', async () => {
    const payload: CreateDonationLinkRequest = {
      label: 'Support on Ko-fi',
      provider: 'kofi',
      url: 'https://ko-fi.com/homelobby',
      description: 'Help cover hardware and power costs.',
      sortOrder: 10,
      enabled: true,
    };

    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ donationLink: sampleDonationLink }, 201, 'Created'),
    );

    const created = await createAdminDonationLink(payload, 'csrf-don-create', okFetch);

    expect(created).toEqual(sampleDonationLink);
    expect(okFetch).toHaveBeenCalledWith('/api/admin/upgrades/donations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-don-create',
      },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
    });

    const badRequestFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ error: 'Invalid donation URL' }, 400, 'Bad Request'),
    );

    await expect(
      createAdminDonationLink(payload, 'csrf-don-bad', badRequestFetch),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Invalid donation URL',
    });

    try {
      await createAdminDonationLink(payload, 'csrf-don-bad', badRequestFetch);
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
    }
  });

  it('updateAdminDonationLink sends PATCH with X-CSRF-Token and parses { donationLink }', async () => {
    const updatedLink: DonationLink = {
      ...sampleDonationLink,
      enabled: false,
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ donationLink: updatedLink }),
    );

    const updated = await updateAdminDonationLink(
      1,
      { enabled: false },
      'csrf-don-patch',
      mockFetch,
    );

    expect(updated).toEqual(updatedLink);
    expect(mockFetch).toHaveBeenCalledWith('/api/admin/upgrades/donations/1', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-don-patch',
      },
      body: JSON.stringify({ enabled: false }),
      credentials: 'same-origin',
    });
  });

  it('deleteAdminDonationLink sends DELETE with X-CSRF-Token', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse({ ok: true }));

    await deleteAdminDonationLink(1, 'csrf-don-del', mockFetch);

    expect(mockFetch).toHaveBeenCalledWith('/api/admin/upgrades/donations/1', {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': 'csrf-don-del',
      },
      credentials: 'same-origin',
    });
  });
});
