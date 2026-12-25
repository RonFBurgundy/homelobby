import { describe, expect, it, vi } from 'vitest';
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_MESSAGE } from '../featureGate';
import {
  ApiError,
  errorMessage,
  mutationHeaders,
  readApiError,
  requestJson,
  requestVoid,
} from '../http';

describe('http helpers', () => {
  describe('readApiError & ApiError', () => {
    it('extracts error message and code from JSON error body into ApiError', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Rate limited', code: 'rate_limited' }), {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      let caught: unknown;
      try {
        await requestJson('/api/test', { method: 'POST' }, fetchMock);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ApiError);
      const apiErr = caught as ApiError;
      expect(apiErr.message).toBe('Rate limited');
      expect(apiErr.status).toBe(429);
      expect(apiErr.code).toBe('rate_limited');
    });

    it('falls back to status and statusText on non-JSON 500 response', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response('<html>bad gateway</html>', {
          status: 500,
          statusText: 'Internal Server Error',
          headers: { 'Content-Type': 'text/html' },
        }),
      );

      await expect(requestJson('/api/test', { method: 'GET' }, fetchMock)).rejects.toMatchObject({
        name: 'ApiError',
        message: '500 Internal Server Error',
        status: 500,
        code: null,
      });
    });

    it('falls back to HTTP <status> when statusText is empty and body is non-JSON', async () => {
      const res = new Response('plain error', { status: 502, statusText: '' });
      await expect(readApiError(res)).resolves.toEqual({
        message: 'HTTP 502',
        code: null,
      });
    });

    it('throws FEATURE_DISABLED_CODE on feature-disabled responses', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Feature disabled', code: FEATURE_DISABLED_CODE }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      await expect(requestVoid('/api/test', { method: 'POST' }, fetchMock)).rejects.toMatchObject({
        name: 'ApiError',
        message: FEATURE_DISABLED_MESSAGE,
        status: 403,
        code: FEATURE_DISABLED_CODE,
      });
    });
  });

  describe('requestJson & requestVoid signal handling', () => {
    it('passes init.signal through untouched and propagates AbortError as-is', async () => {
      const controller = new AbortController();
      const abortErr = new DOMException('The operation was aborted.', 'AbortError');
      const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(abortErr);

      await expect(
        requestJson('/api/test', { method: 'GET', signal: controller.signal }, fetchMock),
      ).rejects.toBe(abortErr);

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/test',
        expect.objectContaining({
          method: 'GET',
          credentials: 'same-origin',
          signal: controller.signal,
        }),
      );
    });
  });

  describe('mutationHeaders', () => {
    it('includes X-CSRF-Token and Content-Type: application/json by default', () => {
      expect(mutationHeaders('tok-123')).toEqual({
        'X-CSRF-Token': 'tok-123',
        'Content-Type': 'application/json',
      });
    });

    it('omits Content-Type when json is false', () => {
      expect(mutationHeaders('tok-123', false)).toEqual({
        'X-CSRF-Token': 'tok-123',
      });
    });
  });

  describe('errorMessage', () => {
    it('returns err.message for Error instances and fallback otherwise', () => {
      expect(errorMessage(new Error('boom'), 'fallback')).toBe('boom');
      expect(errorMessage(new ApiError('api boom', 400), 'fallback')).toBe('api boom');
      expect(errorMessage('string error', 'fallback')).toBe('fallback');
      expect(errorMessage(null, 'fallback')).toBe('fallback');
    });
  });
});
