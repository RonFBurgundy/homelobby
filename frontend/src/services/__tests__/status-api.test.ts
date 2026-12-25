import { describe, expect, it, vi } from 'vitest';
import type { StatusOverviewResponse } from '@homelobby/shared';
import { ApiError, fetchStatusOverview, postAdminStatusRefresh } from '../index';

function createJsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

const sampleOverview: StatusOverviewResponse = {
  summary: {
    overall: 'degraded',
    onlineCount: 1,
    degradedCount: 1,
    offlineCount: 0,
    unknownCount: 0,
    totalCount: 2,
  },
  services: [
    {
      serviceId: 1,
      slug: 'plex',
      name: 'Plex',
      category: 'media',
      state: 'online',
      latencyMs: 38,
      statusCode: 200,
      checkedAt: '2026-12-14T03:00:00.000Z',
      uptime24h: 99.98,
    },
    {
      serviceId: 2,
      slug: 'overseerr',
      name: 'Overseerr',
      category: 'requests',
      state: 'degraded',
      latencyMs: 420,
      statusCode: 503,
      checkedAt: '2026-12-14T03:00:00.000Z',
      uptime24h: 97.5,
    },
  ],
  incident: {
    title: 'Scheduled maintenance',
    content: 'Indexer restart in progress',
    style: 'warning',
    createdDate: '2026-12-14T02:55:00.000Z',
  },
  uptimeProviders: [{ id: 'uptime-kuma', name: 'Uptime Kuma' }],
  updatedAt: '2026-12-14T03:00:00.000Z',
};

describe('status API client', () => {
  it('fetchStatusOverview parses StatusOverviewResponse with same-origin credentials', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sampleOverview));

    const result = await fetchStatusOverview(mockFetch);

    expect(result).toEqual(sampleOverview);
    expect(mockFetch).toHaveBeenCalledWith('/api/status', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('postAdminStatusRefresh sends POST with X-CSRF-Token and parses StatusOverviewResponse', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sampleOverview));

    const result = await postAdminStatusRefresh('csrf-status-1', mockFetch);

    expect(result).toEqual(sampleOverview);
    expect(mockFetch).toHaveBeenCalledWith('/api/admin/status/refresh', {
      method: 'POST',
      headers: {
        'X-CSRF-Token': 'csrf-status-1',
      },
      credentials: 'same-origin',
    });
  });

  it('throws ApiError with status and message on non-OK responses', async () => {
    const forbiddenFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ error: 'Admin role required' }, 403, 'Forbidden'),
    );

    await expect(postAdminStatusRefresh('csrf-status-2', forbiddenFetch)).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      message: 'Admin role required',
    });

    const serverErrorFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('Bad Gateway', { status: 502, statusText: 'Bad Gateway' }),
    );

    try {
      await fetchStatusOverview(serverErrorFetch);
      expect.unreachable('Expected fetchStatusOverview to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({
        status: 502,
        message: '502 Bad Gateway',
      });
    }
  });
});
