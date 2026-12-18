import {
  MusicMixPreviewResponseSchema,
  MusicMixResultResponseSchema,
  MusicMixSchema,
  MusicMixesResponseSchema,
  MusicMixErrorCodeSchema,
  MusicMixGenerateResponseSchema,
  type CreateMusicMixRequest,
  type MusicMix,
  type MusicMixErrorCode,
  type MusicMixGenerateResponse,
  type MusicMixPreviewResponse,
  type MusicMixResultResponse,
  type MusicMixesResponse,
  type UpdateMusicMixRequest,
} from '@homelobby/shared';
import { ApiError } from './api';
import { requestJson, requestVoid } from './trackseerrApi';

const MIXES_URL = '/api/requests/music/mixes';

function mixUrl(id: string, suffix?: 'preview' | 'generate' | 'result'): string {
  const base = `${MIXES_URL}/${encodeURIComponent(id)}`;
  return suffix ? `${base}/${suffix}` : base;
}

function jsonHeaders(csrfToken: string): HeadersInit {
  return { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken };
}

export async function fetchMusicMixes(fetchImpl: typeof fetch = fetch): Promise<MusicMixesResponse> {
  const data = await requestJson(MIXES_URL, { method: 'GET' }, fetchImpl);
  return MusicMixesResponseSchema.parse(data);
}

export async function createMusicMix(
  input: CreateMusicMixRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicMix> {
  const data = await requestJson(
    MIXES_URL,
    { method: 'POST', headers: jsonHeaders(csrfToken), body: JSON.stringify(input) },
    fetchImpl,
  );
  return MusicMixSchema.parse(data);
}

export async function updateMusicMix(
  id: string,
  input: UpdateMusicMixRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicMix> {
  const data = await requestJson(
    mixUrl(id),
    { method: 'PUT', headers: jsonHeaders(csrfToken), body: JSON.stringify(input) },
    fetchImpl,
  );
  return MusicMixSchema.parse(data);
}

export async function deleteMusicMix(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    mixUrl(id),
    { method: 'DELETE', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
}

export async function previewMusicMix(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicMixPreviewResponse> {
  const data = await requestJson(
    mixUrl(id, 'preview'),
    { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
  return MusicMixPreviewResponseSchema.parse(data);
}

export async function generateMusicMix(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicMixGenerateResponse> {
  const data = await requestJson(
    mixUrl(id, 'generate'),
    { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
  return MusicMixGenerateResponseSchema.parse(data);
}

export async function fetchMusicMixResult(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicMixResultResponse> {
  const data = await requestJson(mixUrl(id, 'result'), { method: 'GET' }, fetchImpl);
  return MusicMixResultResponseSchema.parse(data);
}

/** Extracts the mix error code from an ApiError response; null for anything else. */
export function mixErrorCode(err: unknown): MusicMixErrorCode | null {
  if (!(err instanceof ApiError) || err.code === null) {
    return null;
  }
  const parsed = MusicMixErrorCodeSchema.safeParse(err.code);
  return parsed.success ? parsed.data : null;
}
