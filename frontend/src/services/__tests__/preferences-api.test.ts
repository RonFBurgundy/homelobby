import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { fetchUserPreferences, updateUserPreferences } from '../accountApi';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('preferences api', () => {
  it('fetchUserPreferences GETs and parses the payload', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json({ density: 'compact', hiddenServices: ['plex'] }),
    );
    const result = await fetchUserPreferences(fetchImpl);
    expect(result).toEqual({ density: 'compact', hiddenServices: ['plex'], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/account/preferences');
    expect(init?.method).toBe('GET');
  });

  it('rejects a payload that fails schema validation', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ density: 'huge', hiddenServices: [] }));
    await expect(fetchUserPreferences(fetchImpl)).rejects.toThrow();
  });

  it('updateUserPreferences PUTs the JSON patch with the CSRF token', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json({ density: 'compact', hiddenServices: [] }),
    );
    const result = await updateUserPreferences({ density: 'compact' }, 'tok-1', fetchImpl);
    expect(result.density).toBe('compact');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/account/preferences');
    expect(init?.method).toBe('PUT');
    const headers = new Headers(init?.headers);
    expect(headers.get('X-CSRF-Token')).toBe('tok-1');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ density: 'compact' });
  });

  it('rejects on a non-2xx response', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json({ error: 'Invalid preferences payload' }, 400),
    );
    await expect(updateUserPreferences({ density: 'compact' }, 't', fetchImpl)).rejects.toBeInstanceOf(ApiError);
  });
});
