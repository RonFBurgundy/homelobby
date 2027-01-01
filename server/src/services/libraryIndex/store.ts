import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  normalizeCrossFormatAuthor,
  normalizeCrossFormatTitle,
  requestMatchAuthorKey,
  type LibraryFormatMatch,
  type LibraryGenre,
  type LibraryGenreItem,
} from '@homelobby/shared';
import { warnCorruptValue } from '../../db/corruptData.js';
import type { LibraryTitle } from './types.js';

const AuthorsDbSchema = z.array(z.string().max(200)).max(20);

interface GenreCountRow {
  readonly genre: string;
  readonly n: number;
  readonly format: string;
}

interface GenreItemRow {
  readonly external_id: string;
  readonly title: string;
  readonly authors: string;
  readonly cover_url: string | null;
  readonly format: string;
}

function parseAuthors(raw: string, rowId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = AuthorsDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue('library_genre_index', 'authors', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue(
      'library_genre_index',
      'authors',
      rowId,
      err instanceof Error ? err.name : 'parse_error',
    );
    return [];
  }
}

/** External ids compare case-insensitively (MusicBrainz ids are lowercase UUIDs, but tags are not always). */
function normalizeRefValue(value: string): string {
  return value.trim().toLowerCase().slice(0, 100);
}

/** Largest serialized record kept per item; bigger payloads are skipped. */
export const MAX_RECORD_BYTES = 64 * 1024;

export interface LibraryIndexStoreLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface IndexedFormatState {
  readonly sourceId: string;
  readonly format: string;
  readonly indexedAt: string;
}

export interface IndexedSeriesEntry {
  readonly name: string;
  readonly position: number | null;
}

/** Remembered outcome of one series-metadata lookup; `none` means the provider had no match. */
export interface SeriesLookupRecord {
  readonly titleKey: string;
  readonly outcome: 'matched' | 'none';
  readonly seriesName: string | null;
  readonly seriesPosition: number | null;
  readonly lookedUpAt: string;
}

export interface LibraryLookupEntry {
  /** `artist` matches `normAuthor` against indexed music albums; `normTitle` and `refs` are ignored. */
  readonly kind?: 'artist' | undefined;
  readonly normTitle: string;
  readonly normAuthor: string;
  /** `requestMatchAuthorKey` of the artist; required for `artist` entries to match. */
  readonly authorKey?: string | undefined;
  /** External ids (scheme -> value) to match on regardless of title; optional. */
  readonly refs?: Readonly<Record<string, string>> | undefined;
}

export interface LibraryIndexStore {
  /** Atomically swaps every row of one source for `titles` and stamps its state. */
  replaceSource(sourceId: string, format: string, titles: readonly LibraryTitle[], now: string): number;
  clearSource(sourceId: string): void;
  /** Number of title rows currently indexed for a source. */
  sourceRowCount(sourceId: string): number;
  /**
   * Formats holding each (title, author) pair, aligned with the input. An empty author on either
   * side matches on title alone; otherwise the normalised authors must be equal.
   */
  formatsForEntries(entries: ReadonlyArray<LibraryLookupEntry>): string[][];
  /**
   * Matched library items for each (title, author) pair, aligned with the input and ordered
   * with exact-author matches first. Empty `normTitle` yields `[]`.
   */
  matchesForEntries(entries: ReadonlyArray<LibraryLookupEntry>): LibraryFormatMatch[][];
  listGenres(): LibraryGenre[];
  itemsForGenre(genre: string): LibraryGenreItem[];
  seriesByExternalId(sourceId: string): Map<string, IndexedSeriesEntry>;
  titleFor(sourceId: string, externalId: string): string | null;
  /** The full record stored for an item, or null when absent or unreadable. Callers must validate it. */
  recordFor(sourceId: string, externalId: string): unknown | null;
  states(): IndexedFormatState[];
  /** Every remembered series lookup of a source, keyed by external id. */
  seriesLookups(sourceId: string): Map<string, SeriesLookupRecord>;
  saveSeriesLookup(sourceId: string, externalId: string, record: SeriesLookupRecord): void;
  /** Writes one series row without touching the rest of the source (no-op for unknown titles). */
  upsertSeries(sourceId: string, externalId: string, entry: IndexedSeriesEntry, now: string): void;
}

export function createLibraryIndexStore(
  db: Database.Database,
  logger?: LibraryIndexStoreLogger,
): LibraryIndexStore {
  const deleteRecords = db.prepare('DELETE FROM library_item_records WHERE source_id = ?');
  const insertRecord = db.prepare(
    `INSERT OR REPLACE INTO library_item_records
       (source_id, external_id, format, record, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const selectRecord = db.prepare<[string, string], { record: string }>(
    'SELECT record FROM library_item_records WHERE source_id = ? AND external_id = ? LIMIT 1',
  );
  const deleteRefs = db.prepare('DELETE FROM library_external_refs WHERE source_id = ?');
  const insertRef = db.prepare(
    'INSERT OR REPLACE INTO library_external_refs (source_id, external_id, scheme, value) VALUES (?, ?, ?, ?)',
  );
  const selectRefMatches = db.prepare<
    [string, string],
    { format: string; source_id: string; external_id: string; title: string | null }
  >(
    `SELECT t.format, t.source_id, t.external_id, t.title
     FROM library_external_refs r
     JOIN library_title_index t ON t.source_id = r.source_id AND t.external_id = r.external_id
     WHERE r.scheme = ? AND r.value = ?
     ORDER BY t.format, t.source_id, t.external_id`,
  );
  const countRows = db.prepare<[string], { n: number }>(
    'SELECT COUNT(*) AS n FROM library_title_index WHERE source_id = ?',
  );
  const deleteRows = db.prepare('DELETE FROM library_title_index WHERE source_id = ?');
  const deleteGenreRows = db.prepare('DELETE FROM library_genre_index WHERE source_id = ?');
  const deleteSeriesRows = db.prepare('DELETE FROM library_series_index WHERE source_id = ?');
  const deleteState = db.prepare('DELETE FROM library_index_state WHERE source_id = ?');
  const selectTitle = db.prepare<[string, string], { title: string | null }>(
    'SELECT title FROM library_title_index WHERE source_id = ? AND external_id = ? LIMIT 1',
  );
  const insertRow = db.prepare(
    `INSERT OR REPLACE INTO library_title_index
       (source_id, format, external_id, norm_title, norm_author, author_key, title, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertGenreRow = db.prepare(
    `INSERT OR REPLACE INTO library_genre_index
       (source_id, format, genre, external_id, title, authors, cover_url, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertSeriesRow = db.prepare(
    `INSERT OR REPLACE INTO library_series_index
       (source_id, external_id, series_name, series_position, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const upsertState = db.prepare(
    `INSERT INTO library_index_state (source_id, format, indexed_at, item_count)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(source_id) DO UPDATE SET
       format = excluded.format, indexed_at = excluded.indexed_at, item_count = excluded.item_count`,
  );
  const selectMatches = db.prepare<
    [string, string, string, string],
    { format: string; source_id: string; external_id: string; title: string | null }
  >(
    `SELECT format, source_id, external_id, title FROM library_title_index
     WHERE norm_title = ? AND (norm_author = ? OR norm_author = '' OR ? = '')
     ORDER BY (norm_author = ?) DESC, format, source_id, external_id`,
  );
  // One pass for every artist of a request. The normalized key only narrows the candidates.
  const selectArtistMatches = db.prepare<
    [string],
    {
      norm_author: string;
      author_key: string | null;
      format: string;
      source_id: string;
      external_id: string;
      title: string | null;
    }
  >(
    `SELECT norm_author, author_key, format, source_id, external_id, title
     FROM library_title_index
     WHERE format = 'music' AND norm_author IN (SELECT value FROM json_each(?))
     ORDER BY source_id, external_id`,
  );
  const selectGenres = db.prepare<[], GenreCountRow>(
    `SELECT MIN(genre) AS genre, COUNT(*) AS n, format
     FROM library_genre_index
     GROUP BY genre COLLATE NOCASE, format
     ORDER BY genre COLLATE NOCASE, format`,
  );
  const selectGenreItems = db.prepare<[string], GenreItemRow>(
    `SELECT external_id, title, authors, cover_url, format
     FROM library_genre_index
     WHERE genre = ? COLLATE NOCASE
     ORDER BY title COLLATE NOCASE, format, external_id`,
  );
  const selectSeries = db.prepare<
    [string],
    { external_id: string; series_name: string; series_position: number | null }
  >(
    `SELECT external_id, series_name, series_position
     FROM library_series_index
     WHERE source_id = ?`,
  );
  const selectLookups = db.prepare<
    [string],
    {
      external_id: string;
      title_key: string;
      outcome: string;
      series_name: string | null;
      series_position: number | null;
      looked_up_at: string;
    }
  >(
    `SELECT external_id, title_key, outcome, series_name, series_position, looked_up_at
     FROM library_series_lookups WHERE source_id = ?`,
  );
  const upsertLookup = db.prepare(
    `INSERT OR REPLACE INTO library_series_lookups
       (source_id, external_id, title_key, outcome, series_name, series_position, looked_up_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const deleteLookups = db.prepare('DELETE FROM library_series_lookups WHERE source_id = ?');
  const upsertSeriesRow = db.prepare(
    `INSERT OR REPLACE INTO library_series_index
       (source_id, external_id, series_name, series_position, updated_at)
     SELECT ?, ?, ?, ?, ? WHERE EXISTS
       (SELECT 1 FROM library_title_index WHERE source_id = ? AND external_id = ?)`,
  );
  const selectStates = db.prepare<[], { source_id: string; format: string; indexed_at: string }>(
    'SELECT source_id, format, indexed_at FROM library_index_state',
  );

  const replace = db.transaction(
    (sourceId: string, format: string, titles: readonly LibraryTitle[], now: string): number => {
      deleteRows.run(sourceId);
      let count = 0;
      for (const t of titles) {
        const normTitle = normalizeCrossFormatTitle(t.title);
        if (normTitle.length === 0) continue;
        insertRow.run(
          sourceId,
          format,
          t.externalId,
          normTitle,
          normalizeCrossFormatAuthor(t.authors),
          requestMatchAuthorKey(t.authors),
          t.title.trim().slice(0, 500),
          now,
        );
        count += 1;
      }
      upsertState.run(sourceId, format, now, count);

      deleteGenreRows.run(sourceId);
      for (const t of titles) {
        const genres = t.genres;
        if (!genres || genres.length === 0) continue;
        const title = t.title.trim().slice(0, 500);
        const externalId = t.externalId.trim().slice(0, 200);
        if (title.length === 0 || externalId.length === 0) continue;
        const authorsJson = JSON.stringify(t.authors.slice(0, 20).map((a) => a.slice(0, 200)));
        const coverUrl = t.coverUrl && t.coverUrl.length > 0 ? t.coverUrl.slice(0, 2000) : null;
        const seenGenres = new Set<string>();
        for (const rawGenre of genres) {
          const genre = rawGenre.trim().slice(0, 200);
          if (genre.length === 0) continue;
          const genreKey = genre.toLowerCase();
          if (seenGenres.has(genreKey)) continue;
          seenGenres.add(genreKey);
          insertGenreRow.run(sourceId, format, genre, externalId, title, authorsJson, coverUrl, now);
        }
      }

      deleteSeriesRows.run(sourceId);
      for (const t of titles) {
        const seriesName = t.seriesName?.trim().slice(0, 200) ?? '';
        const externalId = t.externalId.trim().slice(0, 200);
        if (seriesName.length === 0 || externalId.length === 0) continue;
        const seriesPosition =
          typeof t.seriesPosition === 'number' && Number.isInteger(t.seriesPosition)
            ? t.seriesPosition
            : null;
        insertSeriesRow.run(sourceId, externalId, seriesName, seriesPosition, now);
      }

      deleteRefs.run(sourceId);
      for (const t of titles) {
        const externalId = t.externalId.trim().slice(0, 200);
        if (!t.refs || externalId.length === 0 || normalizeCrossFormatTitle(t.title).length === 0) continue;
        for (const [scheme, value] of Object.entries(t.refs)) {
          const normalized = normalizeRefValue(value);
          if (normalized.length > 0) insertRef.run(sourceId, externalId, scheme, normalized);
        }
      }

      deleteRecords.run(sourceId);
      let skippedRecords = 0;
      for (const t of titles) {
        if (t.record === undefined || t.record === null) continue;
        const externalId = t.externalId.trim().slice(0, 200);
        if (externalId.length === 0) continue;
        const json = JSON.stringify(t.record);
        if (json === undefined || Buffer.byteLength(json, 'utf8') > MAX_RECORD_BYTES) {
          skippedRecords += 1;
          continue;
        }
        insertRecord.run(sourceId, externalId, format, json, now);
      }
      if (skippedRecords > 0) {
        logger?.warn(
          { source: sourceId, skipped: skippedRecords },
          'Library item records skipped (oversize or unserializable)',
        );
      }

      return count;
    },
  );

  const clear = db.transaction((sourceId: string) => {
    deleteRows.run(sourceId);
    deleteGenreRows.run(sourceId);
    deleteSeriesRows.run(sourceId);
    deleteRefs.run(sourceId);
    deleteRecords.run(sourceId);
    deleteState.run(sourceId);
    deleteLookups.run(sourceId);
  });

  function matchesForEntry(entry: LibraryLookupEntry): LibraryFormatMatch[] {
    const { normTitle, normAuthor } = entry;
    // An external id is an exact identity, so those matches lead; title matches follow.
    const byRef: LibraryFormatMatch[] = [];
    for (const [scheme, value] of Object.entries(entry.refs ?? {})) {
      const normalized = normalizeRefValue(value);
      if (normalized.length === 0) continue;
      for (const r of selectRefMatches.all(scheme, normalized)) {
        byRef.push({ format: r.format, sourceId: r.source_id, externalId: r.external_id, title: r.title });
      }
    }
    if (normTitle.length === 0) return byRef;
    const byTitle = selectMatches.all(normTitle, normAuthor, normAuthor, normAuthor).map((r) => ({
      format: r.format,
      sourceId: r.source_id,
      externalId: r.external_id,
      title: r.title,
    }));
    return [...byRef, ...byTitle];
  }

  /** One match per artist entry and source is enough to say "owned". */
  function artistMatches(
    entries: ReadonlyArray<LibraryLookupEntry>,
  ): (entry: LibraryLookupEntry) => LibraryFormatMatch[] {
    const artists = entries
      .filter((e) => e.kind === 'artist' && e.normAuthor.length > 0)
      .map((e) => e.normAuthor);
    type Row = ReturnType<typeof selectArtistMatches.all>[number];
    const byArtist = new Map<string, Row[]>();
    if (artists.length > 0) {
      for (const r of selectArtistMatches.all(JSON.stringify([...new Set(artists)]))) {
        const found = byArtist.get(r.norm_author);
        if (found) found.push(r);
        else byArtist.set(r.norm_author, [r]);
      }
    }
    return (entry) => {
      const wanted = entry.authorKey ?? '';
      const perSource = new Map<string, LibraryFormatMatch>();
      for (const r of byArtist.get(entry.normAuthor) ?? []) {
        // Rows indexed before the exact key was stored only answer to a name that lost nothing.
        if (wanted === '' || wanted !== (r.author_key ?? r.norm_author)) continue;
        if (perSource.has(r.source_id)) continue;
        perSource.set(r.source_id, {
          format: r.format,
          sourceId: r.source_id,
          externalId: r.external_id,
          title: r.title,
        });
      }
      return [...perSource.values()];
    };
  }

  function matchesForAll(entries: ReadonlyArray<LibraryLookupEntry>): LibraryFormatMatch[][] {
    const artists = artistMatches(entries);
    return entries.map((entry) =>
      entry.kind === 'artist' ? artists(entry) : matchesForEntry(entry),
    );
  }

  return {
    replaceSource: (sourceId, format, titles, now) => replace(sourceId, format, titles, now),
    clearSource: (sourceId) => clear(sourceId),
    sourceRowCount: (sourceId) => countRows.get(sourceId)?.n ?? 0,
    formatsForEntries: (entries) =>
      matchesForAll(entries).map((matches) => [...new Set(matches.map((m) => m.format))]),
    matchesForEntries: (entries) => matchesForAll(entries),
    listGenres: () =>
      selectGenres.all().map((r) => ({
        name: r.genre,
        itemCount: r.n,
        format: r.format,
      })),
    itemsForGenre: (genre) => {
      const trimmed = genre.trim();
      if (trimmed.length === 0) return [];
      return selectGenreItems.all(trimmed).map((r) => ({
        externalId: r.external_id,
        title: r.title,
        authors: parseAuthors(r.authors, `${r.format}:${r.external_id}`),
        coverUrl: r.cover_url,
        format: r.format,
      }));
    },
    titleFor: (sourceId, externalId) =>
      selectTitle.get(sourceId, externalId)?.title ?? null,
    recordFor: (sourceId, externalId) => {
      const row = selectRecord.get(sourceId, externalId);
      if (!row) return null;
      try {
        return JSON.parse(row.record) as unknown;
      } catch (err) {
        logger?.warn(
          { sourceId, externalId, err: err instanceof Error ? err.name : 'parse_error' },
          'Stored library item record is not valid JSON',
        );
        return null;
      }
    },
    seriesByExternalId: (sourceId) => {
      const map = new Map<string, IndexedSeriesEntry>();
      for (const row of selectSeries.all(sourceId)) {
        map.set(row.external_id, {
          name: row.series_name,
          position: row.series_position,
        });
      }
      return map;
    },
    seriesLookups: (sourceId) => {
      const map = new Map<string, SeriesLookupRecord>();
      for (const row of selectLookups.all(sourceId)) {
        map.set(row.external_id, {
          titleKey: row.title_key,
          outcome: row.outcome === 'matched' ? 'matched' : 'none',
          seriesName: row.series_name,
          seriesPosition: row.series_position,
          lookedUpAt: row.looked_up_at,
        });
      }
      return map;
    },
    saveSeriesLookup: (sourceId, externalId, r) => {
      upsertLookup.run(
        sourceId,
        externalId,
        r.titleKey,
        r.outcome,
        r.seriesName,
        r.seriesPosition,
        r.lookedUpAt,
      );
    },
    upsertSeries: (sourceId, externalId, entry, now) => {
      upsertSeriesRow.run(
        sourceId,
        externalId,
        entry.name.slice(0, 200),
        entry.position,
        now,
        sourceId,
        externalId,
      );
    },
    states: () =>
      selectStates.all().map((r) => ({
        sourceId: r.source_id,
        format: r.format,
        indexedAt: r.indexed_at,
      })),
  };
}
