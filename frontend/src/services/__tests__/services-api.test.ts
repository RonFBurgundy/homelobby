import { describe, expect, it, vi } from 'vitest';
import type { AdminServiceItem, CreateServiceRequest, ServiceItem } from '@homelobby/shared';
import {
  ApiError,
  createAdminService,
  deleteAdminService,
  fetchAdminServices,
  fetchServices,
  updateAdminService,
} from '../index';

function createJsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

const sampleService: ServiceItem = {
  id: 1,
  slug: 'plex',
  name: 'Plex',
  description: 'Media server',
  category: 'media',
  categories: ['media'],
  launchUrl: 'https://plex.example.com',
  launchLinkUsersCanSee: true,
  actionLabel: 'Open',
  extraLinks: [{ label: 'Get the App', url: 'https://www.plex.tv/media-server-downloads/' }],
  appLinks: [],
  icon: 'tv',
  visibility: 'all_users',
  sortOrder: 10,
  enabled: true,
};

const sampleAdminService: AdminServiceItem = {
  ...sampleService,
  launchUrl: 'https://plex.example.com',
  launchLinkVisibility: 'auto',
  healthProbeUrl: 'https://plex.example.com/identity',
  allowedSubjects: [],
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

describe('services API client', () => {
  it('fetchServices parses ServiceItem[] with same-origin credentials', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ services: [sampleService] }),
    );

    const services = await fetchServices(mockFetch);

    expect(services).toEqual([sampleService]);
    expect(mockFetch).toHaveBeenCalledWith('/api/services', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchAdminServices parses AdminServiceItem[] with same-origin credentials', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ services: [sampleAdminService] }),
    );

    const services = await fetchAdminServices(mockFetch);

    expect(services).toEqual([sampleAdminService]);
    expect(mockFetch).toHaveBeenCalledWith('/api/admin/services', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('createAdminService sends POST, JSON payload, X-CSRF-Token, and parses { service }', async () => {
    const payload: CreateServiceRequest = {
      slug: 'plex',
      name: 'Plex',
      description: 'Media server',
      category: 'media',
      categories: ['media'],
      launchUrl: 'https://plex.example.com',
      launchLinkVisibility: 'auto',
      actionLabel: 'Open',
      extraLinks: [{ label: 'Get the App', url: 'https://www.plex.tv/media-server-downloads/' }],
      appLinks: [],
      healthProbeUrl: 'https://plex.example.com/identity',
      icon: 'tv',
      visibility: 'all_users',
      allowedSubjects: [],
      sortOrder: 10,
      enabled: true,
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ service: sampleAdminService }, 201, 'Created'),
    );

    const created = await createAdminService(payload, 'csrf-create-1', mockFetch);

    expect(created).toEqual(sampleAdminService);
    expect(mockFetch).toHaveBeenCalledWith('/api/admin/services', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-create-1',
      },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
    });
  });

  it('updateAdminService sends PATCH with X-CSRF-Token and throws ApiError on 409', async () => {
    const updatedService: AdminServiceItem = {
      ...sampleAdminService,
      name: 'Plex Media',
    };

    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ service: updatedService }),
    );

    const updated = await updateAdminService(1, { name: 'Plex Media' }, 'csrf-patch-1', okFetch);

    expect(updated).toEqual(updatedService);
    expect(okFetch).toHaveBeenCalledWith('/api/admin/services/1', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-patch-1',
      },
      body: JSON.stringify({ name: 'Plex Media' }),
      credentials: 'same-origin',
    });

    const conflictFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ error: 'A service with this slug already exists' }, 409, 'Conflict'),
    );

    await expect(
      updateAdminService(1, { slug: 'existing' }, 'csrf-patch-2', conflictFetch),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      message: 'A service with this slug already exists',
    });

    try {
      await updateAdminService(1, { slug: 'existing' }, 'csrf-patch-2', conflictFetch);
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
    }
  });

  it('deleteAdminService sends DELETE with X-CSRF-Token and same-origin credentials', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ ok: true }),
    );

    await deleteAdminService(1, 'csrf-del-1', mockFetch);

    expect(mockFetch).toHaveBeenCalledWith('/api/admin/services/1', {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': 'csrf-del-1',
      },
      credentials: 'same-origin',
    });
  });
});
