import type Database from 'better-sqlite3';
import { normalizeCrossFormatAuthor, normalizeCrossFormatTitle } from '@homelobby/shared';
import type { LibraryTitle } from './types.js';

export interface IndexedFormatState {
  readonly sourceId: string;
  readonly format: string;
  readonly indexedAt: string;
}

export interface LibraryIndexStore {
  /** Atomically swaps every row of one source for `titles` and stamps its state. */
  replaceSource(sourceId: string, format: string, titles: readonly LibraryTitle[], now: string): number;
  clearSource(sourceId: string): void;
  /**
   * Formats holding each (title, author) pair, aligned with the input. An empty author on either
   * side matches on title alone; otherwise the normalised authors must be equal.
   */
  formatsForEntries(
    entries: ReadonlyArray<{ readonly normTitle: string; readonly normAuthor: string }>,
  ): string[][];
  states(): IndexedFormatState[];
}

export function createLibraryIndexStore(db: Database.Database): LibraryIndexStore {
  const deleteRows = db.prepare('DELETE FROM library_title_index WHERE source_id = ?');
  const deleteState = db.prepare('DELETE FROM library_index_state WHERE source_id = ?');
  const insertRow = db.prepare(
    `INSERT OR REPLACE INTO library_title_index
       (source_id, format, external_id, norm_title, norm_author, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const upsertState = db.prepare(
    `INSERT INTO library_index_state (source_id, format, indexed_at, item_count)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(source_id) DO UPDATE SET
       format = excluded.format, indexed_at = excluded.indexed_at, item_count = excluded.item_count`,
  );
  const selectFormats = db.prepare<[string, string, string], { format: string }>(
    `SELECT DISTINCT format FROM library_title_index
     WHERE norm_title = ? AND (norm_author = ? OR norm_author = '' OR ? = '')`,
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
          now,
        );
        count += 1;
      }
      upsertState.run(sourceId, format, now, count);
      return count;
    },
  );

  const clear = db.transaction((sourceId: string) => {
    deleteRows.run(sourceId);
    deleteState.run(sourceId);
  });

  return {
    replaceSource: (sourceId, format, titles, now) => replace(sourceId, format, titles, now),
    clearSource: (sourceId) => clear(sourceId),
    formatsForEntries: (entries) =>
      entries.map(({ normTitle, normAuthor }) =>
        normTitle.length === 0
          ? []
          : selectFormats.all(normTitle, normAuthor, normAuthor).map((r) => r.format),
      ),
    states: () =>
      selectStates.all().map((r) => ({
        sourceId: r.source_id,
        format: r.format,
        indexedAt: r.indexed_at,
      })),
  };
}
