import {
  MusicTasteSourcesResponseSchema,
  TasteFeedbackResponseSchema,
  TasteMapSchema,
  TasteSettingsSchema,
  type DiscoverItemEvent,
  type MusicTasteSourcesResponse,
  type TasteFeedbackKind,
  type TasteFeedbackRequest,
  type TasteFeedbackResponse,
  type TasteMap,
  type TasteMapWindow,
  type TasteSettings,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function mutationHeaders(csrfToken: string): Record<string, string> {
  return { ...JSON_HEADERS, 'X-CSRF-Token': csrfToken };
}

/** Taste sources the signed-in user can use; empty means the taste features stay hidden. */
export async function fetchTasteSources(
  fetchImpl: typeof fetch = fetch,
): Promise<MusicTasteSourcesResponse> {
  const data = await requestJson('/api/taste/sources', { method: 'GET' }, fetchImpl);
  return MusicTasteSourcesResponseSchema.parse(data);
}

export async function fetchTasteMap(
  window: TasteMapWindow = '365d',
  fetchImpl: typeof fetch = fetch,
): Promise<TasteMap> {
  const data = await requestJson(
    `/api/taste/map?window=${encodeURIComponent(window)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return TasteMapSchema.parse(data);
}

export async function fetchTasteSettings(fetchImpl: typeof fetch = fetch): Promise<TasteSettings> {
  const data = await requestJson('/api/taste/settings', { method: 'GET' }, fetchImpl);
  return TasteSettingsSchema.parse(data);
}

export async function saveTasteGenres(
  liked: readonly string[],
  hidden: readonly string[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TasteSettings> {
  const data = await requestJson(
    '/api/taste/genres',
    { method: 'PUT', headers: mutationHeaders(csrfToken), body: JSON.stringify({ liked, hidden }) },
    fetchImpl,
  );
  return TasteSettingsSchema.parse(data);
}

export async function sendTasteFeedback(
  request: TasteFeedbackRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TasteFeedbackResponse> {
  const data = await requestJson(
    '/api/taste/feedback',
    { method: 'POST', headers: mutationHeaders(csrfToken), body: JSON.stringify(request) },
    fetchImpl,
  );
  return TasteFeedbackResponseSchema.parse(data);
}

export async function undoTasteFeedback(
  kind: TasteFeedbackKind,
  key: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TasteSettings> {
  const data = await requestJson(
    `/api/taste/feedback/${encodeURIComponent(kind)}/${encodeURIComponent(key)}`,
    { method: 'DELETE', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
  return TasteSettingsSchema.parse(data);
}

/** Fire-and-forget: reports a card view or tap and never throws, so it can not break the UI. */
export async function recordDiscoverEvent(
  event: DiscoverItemEvent,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    await requestJson(
      '/api/taste/events',
      { method: 'POST', headers: mutationHeaders(csrfToken), body: JSON.stringify(event) },
      fetchImpl,
    );
  } catch (err) {
    console.warn('Could not record discover event', {
      row: event.row,
      event: event.event,
      err: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
