import { describe, expect, it, vi } from 'vitest';
import type { UserStatsResponse } from '@homelobby/shared';
import { ApiError, fetchFooterStats, fetchMyStats } from '../index';

function createJsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

const sampleConfiguredStats: UserStatsResponse = {
  configured: true,
  username: 'alice',
  watchTime: [
    { queryDays: 1, totalPlays: 3, totalTimeSeconds: 2700 },
    { queryDays: 7, totalPlays: 14, totalTimeSeconds: 28800 },
    { queryDays: 30, totalPlays: 48, totalTimeSeconds: 109080 },
    { queryDays: 0, totalPlays: 320, totalTimeSeconds: 512280 },
  ],
  topPlayers: [
    { playerName: 'Plex Web', platform: 'Chrome', totalPlays: 180 },
    { playerName: 'Plexamp', platform: 'Android', totalPlays: 140 },
  ],
  recentHistory: [
    {
      title: 'Dune: Part Two',
      fullTitle: 'Dune: Part Two (2024)',
      mediaType: 'movie',
      year: 2024,
      playedAt: '2026-12-14T02:15:00.000Z',
      durationSeconds: 9960,
      watchedStatus: 0.94,
      player: 'Plex Web',
    },
  ],
  fetchedAt: '2026-12-14T03:00:00.000Z',
};

const sampleUnconfiguredStats: UserStatsResponse = {
  configured: false,
  reason: 'Tautulli integration is not configured yet.',
};

describe('stats API client', () => {
  it('fetchMyStats(false) parses configured payload with same-origin credentials', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse(sampleConfiguredStats));

    const result = await fetchMyStats(false, mockFetch);

    expect(result).toEqual(sampleConfiguredStats);
    expect(mockFetch).toHaveBeenCalledWith('/api/stats/me', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchMyStats(true) calls /api/stats/me?refresh=1 and handles configured: false', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse(sampleUnconfiguredStats));

    const result = await fetchMyStats(true, mockFetch);

    expect(result).toEqual(sampleUnconfiguredStats);
    expect(mockFetch).toHaveBeenCalledWith('/api/stats/me?refresh=1', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('throws ApiError with status and message on non-OK 502 response', async () => {
    const serverErrorFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Bad Gateway', { status: 502, statusText: 'Bad Gateway' }));

    try {
      await fetchMyStats(false, serverErrorFetch);
      expect.unreachable('Expected fetchMyStats to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({
        status: 502,
        message: '502 Bad Gateway',
      });
    }
  });
});

describe('fetchFooterStats', () => {
  it('GETs /api/stats/footer and returns the validated stats array', async () => {
    const stat = { id: 'tautulli:plays', label: 'Plays', value: '3', serviceSlug: 'tautulli' };
    const mockFetch = vi.fn().mockResolvedValue(createJsonResponse({ stats: [stat] }));
    await expect(fetchFooterStats(mockFetch)).resolves.toEqual([stat]);
    expect(mockFetch).toHaveBeenCalledWith('/api/stats/footer', expect.objectContaining({ method: 'GET' }));
  });

  it('rejects a response that breaks the shared schema', async () => {
    const mockFetch = vi.fn().mockResolvedValue(createJsonResponse({ stats: [{ id: '' }] }));
    await expect(fetchFooterStats(mockFetch)).rejects.toThrow();
  });
});
