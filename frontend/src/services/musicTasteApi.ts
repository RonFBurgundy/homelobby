import {
  HistoryImportBatchResponseSchema,
  HistoryImportProgressSchema,
  HistoryImportSourcesResponseSchema,
  MusicGenreSearchResponseSchema,
  MusicTasteSourcesResponseSchema,
  StartHistoryImportResponseSchema,
  TasteFeedbackResponseSchema,
  TasteMapSchema,
  TasteMapTimelineSchema,
  TasteSettingsSchema,
  type DiscoverItemEvent,
  type HistoryImportBatchRequest,
  type HistoryImportBatchResponse,
  type HistoryImportProgress,
  type HistoryImportSourcesResponse,
  type MusicTasteSourcesResponse,
  type StartHistoryImportRequest,
  type StartHistoryImportResponse,
  type TasteFeedbackKind,
  type TasteFeedbackRequest,
  type TasteFeedbackResponse,
  type TasteMap,
  type TasteMapTimeline,
  type TasteMapWindow,
  type TasteSettings,
} from '@homelobby/shared';
import { mutationHeaders, requestJson } from './http';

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

/** Monthly rolling-year genre and artist weights for scrubbing the All time taste map. */
export async function fetchTasteMapTimeline(
  fetchImpl: typeof fetch = fetch,
): Promise<TasteMapTimeline> {
  const data = await requestJson('/api/taste/map/timeline', { method: 'GET' }, fetchImpl);
  return TasteMapTimelineSchema.parse(data);
}

export async function fetchTasteSettings(fetchImpl: typeof fetch = fetch): Promise<TasteSettings> {
  const data = await requestJson('/api/taste/settings', { method: 'GET' }, fetchImpl);
  return TasteSettingsSchema.parse(data);
}

export async function searchTasteGenres(
  q: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const data = await requestJson(
    `/api/music/taste/genres/search?q=${encodeURIComponent(q)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicGenreSearchResponseSchema.parse(data).genres;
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
    { method: 'DELETE', headers: mutationHeaders(csrfToken, false) },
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

/** History import sources the signed-in user can upload listening history into. */
export async function fetchHistoryImportSources(
  fetchImpl: typeof fetch = fetch,
): Promise<HistoryImportSourcesResponse> {
  const data = await requestJson('/api/taste/history-import/sources', { method: 'GET' }, fetchImpl);
  return HistoryImportSourcesResponseSchema.parse(data);
}

/** Starts a new history import job on the given source. */
export async function startHistoryImport(
  sourceId: string,
  request: StartHistoryImportRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<StartHistoryImportResponse> {
  const data = await requestJson(
    `/api/taste/history-import/${encodeURIComponent(sourceId)}/jobs`,
    { method: 'POST', headers: mutationHeaders(csrfToken), body: JSON.stringify(request) },
    fetchImpl,
  );
  return StartHistoryImportResponseSchema.parse(data);
}

/** Uploads one batch of compact plays to an active history import job. */
export async function sendHistoryImportPlays(
  sourceId: string,
  jobId: string,
  request: HistoryImportBatchRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HistoryImportBatchResponse> {
  const data = await requestJson(
    `/api/taste/history-import/${encodeURIComponent(sourceId)}/jobs/${encodeURIComponent(jobId)}/plays`,
    { method: 'POST', headers: mutationHeaders(csrfToken), body: JSON.stringify(request) },
    fetchImpl,
  );
  return HistoryImportBatchResponseSchema.parse(data);
}

/** Marks all batches sent and tells the source to finalize the history import job. */
export async function finishHistoryImport(
  sourceId: string,
  jobId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HistoryImportProgress> {
  const data = await requestJson(
    `/api/taste/history-import/${encodeURIComponent(sourceId)}/jobs/${encodeURIComponent(jobId)}/finish`,
    { method: 'POST', headers: mutationHeaders(csrfToken, false) },
    fetchImpl,
  );
  return HistoryImportProgressSchema.parse(data);
}

/** Aborts an in-progress history import job. */
export async function abortHistoryImport(
  sourceId: string,
  jobId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HistoryImportProgress> {
  const data = await requestJson(
    `/api/taste/history-import/${encodeURIComponent(sourceId)}/jobs/${encodeURIComponent(jobId)}/abort`,
    { method: 'POST', headers: mutationHeaders(csrfToken, false) },
    fetchImpl,
  );
  return HistoryImportProgressSchema.parse(data);
}

/** Polls the current progress of a history import job. */
export async function fetchHistoryImportStatus(
  sourceId: string,
  jobId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HistoryImportProgress> {
  const data = await requestJson(
    `/api/taste/history-import/${encodeURIComponent(sourceId)}/jobs/${encodeURIComponent(jobId)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return HistoryImportProgressSchema.parse(data);
}
