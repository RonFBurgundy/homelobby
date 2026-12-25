import type { MusicLayoutRow } from '@homelobby/shared';

export interface RawTrackseerrLayoutRow {
  readonly key?: string;
  readonly title?: string;
  readonly hidden?: boolean;
}

export interface RawTrackseerrLayoutResponse {
  readonly rows?: RawTrackseerrLayoutRow[];
}

export function normalizeLayoutRows(
  payload: RawTrackseerrLayoutResponse | RawTrackseerrLayoutRow[],
): MusicLayoutRow[] {
  const rawRows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.rows)
      ? payload.rows
      : [];

  const rows: MusicLayoutRow[] = [];
  for (const raw of rawRows) {
    const key = typeof raw.key === 'string' ? raw.key.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (key.length === 0 || title.length === 0) {
      continue;
    }
    rows.push({
      key,
      title,
      hidden: Boolean(raw.hidden),
    });
  }
  return rows;
}
