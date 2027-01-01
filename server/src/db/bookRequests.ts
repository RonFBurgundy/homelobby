import type Database from 'better-sqlite3';
import { warnCorruptValue } from './corruptData.js';
import { z } from 'zod';
import {
  BookRequestKindSchema,
  BookRequestStatusSchema,
  isSameRequestedWork,
  type AuthUser,
  type BookRequestKind,
  type BookRequestRecord,
  type BookRequestStatus,
  type CreateBookRequest,
} from '@homelobby/shared';

const AuthorsDbSchema = z.array(z.string());

interface BookRequestRow {
  readonly id: number;
  readonly user_id: number;
  readonly username: string;
  readonly kind: string;
  readonly external_id: string | null;
  readonly title: string;
  readonly authors: string;
  readonly publish_year: number | null;
  readonly isbn: string | null;
  readonly cover_url: string | null;
  readonly status: string;
  readonly note: string;
  readonly created_at: string;
  readonly updated_at: string;
}

function parseAuthors(raw: string, rowId: number): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = AuthorsDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue('book_requests', 'authors', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue('book_requests', 'authors', rowId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

function mapBookRequestRow(row: BookRequestRow, viewerUserId?: number): BookRequestRecord {
  const kindParsed = BookRequestKindSchema.safeParse(row.kind);
  const statusParsed = BookRequestStatusSchema.safeParse(row.status);
  if (!kindParsed.success) warnCorruptValue('book_requests', 'kind', row.id, 'unknown_kind');
  if (!statusParsed.success) warnCorruptValue('book_requests', 'status', row.id, 'unknown_status');
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    requestedBy: row.username,
    requestedByViewer: viewerUserId !== undefined ? row.user_id === viewerUserId : false,
    kind: kindParsed.success ? kindParsed.data : 'ebook',
    externalId: row.external_id,
    title: row.title,
    authors: parseAuthors(row.authors, row.id),
    publishYear: row.publish_year,
    isbn: row.isbn,
    coverUrl: row.cover_url,
    status: statusParsed.success ? statusParsed.data : 'pending',
    note: row.note,
    download: null,
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const BOOK_REQUEST_SELECT = `
  SELECT
    r.id,
    r.user_id,
    u.username,
    r.kind,
    r.external_id,
    r.title,
    r.authors,
    r.publish_year,
    r.isbn,
    r.cover_url,
    r.status,
    r.note,
    r.created_at,
    r.updated_at
  FROM book_requests r
  JOIN users u ON u.id = r.user_id
`;

/** Counts a user's book requests of one kind since `sinceIso`, excluding rejected ones. */
export function countBookRequestsSince(
  db: Database.Database,
  userId: number,
  kind: BookRequestKind,
  sinceIso: string,
): number {
  const row = db
    .prepare<[number, string, string], { n: number }>(
      `SELECT COUNT(*) AS n FROM book_requests
       WHERE user_id = ? AND kind = ? AND created_at >= ? AND status != 'rejected'`,
    )
    .get(userId, kind, sinceIso);
  return row?.n ?? 0;
}

/** All of a user's book requests of every kind and status (what `listBookRequestsForUser` pages over). */
export function countBookRequestsForUser(db: Database.Database, userId: number): number {
  const row = db
    .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM book_requests WHERE user_id = ?')
    .get(userId);
  return row?.n ?? 0;
}

export function listBookRequestsForUser(
  db: Database.Database,
  user: AuthUser,
  limit = 100,
): BookRequestRecord[] {
  const rows = db
    .prepare<[number, number], BookRequestRow>(
      `
      ${BOOK_REQUEST_SELECT}
      WHERE r.user_id = ?
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ?
      `,
    )
    .all(user.id, limit);
  return rows.map((row) => mapBookRequestRow(row, user.id));
}

export function listBookRequestsForUserPage(
  db: Database.Database,
  user: AuthUser,
  limit: number,
  offset: number,
): { readonly requests: BookRequestRecord[]; readonly hasMore: boolean } {
  const rows = db
    .prepare<[number, number, number], BookRequestRow>(
      `
      ${BOOK_REQUEST_SELECT}
      WHERE r.user_id = ?
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ? OFFSET ?
      `,
    )
    .all(user.id, limit + 1, offset);
  const hasMore = rows.length > limit;
  return { requests: rows.slice(0, limit).map((row) => mapBookRequestRow(row, user.id)), hasMore };
}

export function listAllBookRequestsPage(
  db: Database.Database,
  limit: number,
  offset: number,
  viewerUserId?: number,
): { readonly requests: BookRequestRecord[]; readonly hasMore: boolean } {
  const rows = db
    .prepare<[number, number], BookRequestRow>(
      `
      ${BOOK_REQUEST_SELECT}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ? OFFSET ?
      `,
    )
    .all(limit + 1, offset);
  const hasMore = rows.length > limit;
  return { requests: rows.slice(0, limit).map((row) => mapBookRequestRow(row, viewerUserId)), hasMore };
}

export function listAllBookRequests(
  db: Database.Database,
  limit = 20,
  viewerUserId?: number,
): BookRequestRecord[] {
  const rows = db
    .prepare<[number], BookRequestRow>(
      `
      ${BOOK_REQUEST_SELECT}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ?
      `,
    )
    .all(limit);
  return rows.map((row) => mapBookRequestRow(row, viewerUserId));
}

/** An open request plus when the library was last checked for it (internal; not a shared contract). */
/** The user's own pending and approved requests of one kind, newest first. */
export function listOpenBookRequestsForUser(
  db: Database.Database,
  user: AuthUser,
  kind: BookRequestKind,
): BookRequestRecord[] {
  const rows = db
    .prepare<[number, BookRequestKind], BookRequestRow>(
      `
      ${BOOK_REQUEST_SELECT}
      WHERE r.user_id = ? AND r.kind = ? AND r.status IN ('pending', 'approved')
      ORDER BY r.created_at DESC, r.id DESC
      `,
    )
    .all(user.id, kind);
  return rows.map((row) => mapBookRequestRow(row, user.id));
}

export type OpenBookRequest = BookRequestRecord & { readonly libraryCheckedAt: string | null };

/** Every request still waiting on the library (pending or approved), oldest first. */
export function listOpenBookRequests(db: Database.Database): OpenBookRequest[] {
  const rows = db
    .prepare<[], BookRequestRow & { library_checked_at: string | null }>(
      `
      ${BOOK_REQUEST_SELECT.replace('r.updated_at', 'r.updated_at,\n    r.library_checked_at')}
      WHERE r.status IN ('pending', 'approved')
      ORDER BY r.id ASC
      `,
    )
    .all();
  return rows.map((row) => ({
    ...mapBookRequestRow(row),
    libraryCheckedAt: row.library_checked_at,
  }));
}

export function getBookRequestById(
  db: Database.Database,
  id: number,
  viewerUserId?: number,
): BookRequestRecord | null {
  const row = db
    .prepare<[number], BookRequestRow>(
      `
      ${BOOK_REQUEST_SELECT}
      WHERE r.id = ?
      `,
    )
    .get(id);
  return row ? mapBookRequestRow(row, viewerUserId) : null;
}

export function createBookRequest(
  db: Database.Database,
  user: AuthUser,
  input: CreateBookRequest,
  options?: {
    readonly status?: BookRequestStatus;
    /** The fulfilment backend the request was forwarded to and the id it tracks it by. */
    readonly fulfilment?: { readonly backend: string; readonly ref: string | null };
  },
): BookRequestRecord {
  const existing = listOpenBookRequestsForUser(db, user, input.kind).find((r) =>
    isSameRequestedWork(input, r),
  );
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare<
      [
        number,
        BookRequestKind,
        string | null,
        string,
        string,
        number | null,
        string | null,
        string | null,
        BookRequestStatus,
        string,
        string,
        string,
        string | null,
        string | null,
      ]
    >(
      `
      INSERT INTO book_requests (
        user_id,
        kind,
        external_id,
        title,
        authors,
        publish_year,
        isbn,
        cover_url,
        status,
        note,
        created_at,
        updated_at,
        fulfilment_backend,
        fulfilment_ref
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    )
    .run(
      user.id,
      input.kind,
      input.externalId ?? null,
      input.title,
      JSON.stringify(input.authors),
      input.publishYear ?? null,
      input.isbn ?? null,
      input.coverUrl ?? null,
      options?.status ?? 'pending',
      input.note ?? '',
      now,
      now,
      options?.fulfilment?.backend ?? null,
      options?.fulfilment?.ref ?? null,
    );

  const inserted = getBookRequestById(db, Number(result.lastInsertRowid), user.id);
  if (!inserted) {
    throw new Error('Failed to create book request');
  }
  return inserted;
}

export function markBookRequestAvailable(db: Database.Database, id: number): boolean {
  const now = new Date().toISOString();
  const result = db
    .prepare<[string, number]>(
      `
      UPDATE book_requests
      SET status = 'available', updated_at = ?
      WHERE id = ? AND status IN ('pending', 'approved')
      `,
    )
    .run(now, id);
  return result.changes > 0;
}

/**
 * Updates a still-pending book request after background Shelfmark fulfillment finishes.
 * Guarded by `status = 'pending'` so it never overwrites terminal states or deleted rows.
 */
/** Marks a still-pending request as never forwarded, after its hand-off to the backend failed. */
export function clearBookRequestHandoff(db: Database.Database, id: number): void {
  db.prepare<[number]>(
    `UPDATE book_requests SET fulfilment_backend = NULL, fulfilment_ref = NULL
     WHERE id = ? AND status = 'pending'`,
  ).run(id);
}

export function updateBookRequestFulfillment(
  db: Database.Database,
  id: number,
  update: { readonly status?: 'approved'; readonly note?: string; readonly ref?: string | null },
): boolean {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];
  if (update.status !== undefined) {
    sets.push('status = ?');
    params.push(update.status);
  }
  if (update.note !== undefined) {
    sets.push('note = ?');
    params.push(update.note);
  }
  if (update.ref !== undefined) {
    sets.push('fulfilment_ref = ?');
    params.push(update.ref);
  }
  if (sets.length === 0) {
    return false;
  }
  sets.push('updated_at = ?');
  params.push(new Date().toISOString(), id);
  const result = db
    .prepare<Array<string | number | null>>(
      `
      UPDATE book_requests
      SET ${sets.join(', ')}
      WHERE id = ? AND status = 'pending'
      `,
    )
    .run(...params);
  return result.changes > 0;
}

/** Available requests whose "available" notification has not been delivered yet. */
export function listUndeliveredAvailableBookRequests(
  db: Database.Database,
  limit: number,
): BookRequestRecord[] {
  return db
    .prepare<[number], BookRequestRow>(
      `
      ${BOOK_REQUEST_SELECT}
      WHERE r.status = 'available' AND r.available_notified_at IS NULL
      ORDER BY r.id ASC
      LIMIT ?
      `,
    )
    .all(limit)
    .map((row) => mapBookRequestRow(row));
}

/** Records that the requester has been told the request is available. */
export function markBookRequestAvailableNotified(db: Database.Database, id: number): void {
  db.prepare<[string, number]>(
    'UPDATE book_requests SET available_notified_at = ? WHERE id = ? AND available_notified_at IS NULL',
  ).run(new Date().toISOString(), id);
}

export function markBookRequestLibraryChecked(db: Database.Database, ids: number[]): void {
  if (ids.length === 0) return;
  const now = new Date().toISOString();
  const stmt = db.prepare<[string, number]>(
    'UPDATE book_requests SET library_checked_at = ? WHERE id = ?',
  );
  db.transaction((list: number[]) => {
    for (const id of list) stmt.run(now, id);
  })(ids);
}

export function getBookRequestLibraryCheckedAt(
  db: Database.Database,
  ids: number[],
): Map<number, string | null> {
  const result = new Map<number, string | null>();
  const CHUNK = 500;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db
      .prepare<number[], { id: number; library_checked_at: string | null }>(
        `SELECT id, library_checked_at FROM book_requests WHERE id IN (${placeholders})`,
      )
      .all(...chunk);
    for (const row of rows) {
      result.set(row.id, row.library_checked_at);
    }
  }
  return result;
}

/** Where a request was forwarded (internal; never part of an API response). */
export interface BookFulfilmentHandoff {
  readonly fulfilmentBackend: string | null;
  readonly fulfilmentRef: string | null;
}

export function getBookRequestFulfilments(
  db: Database.Database,
  ids: readonly number[],
): Map<number, BookFulfilmentHandoff> {
  const result = new Map<number, BookFulfilmentHandoff>();
  const CHUNK = 500;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db
      .prepare<number[], { id: number; fulfilment_backend: string | null; fulfilment_ref: string | null }>(
        `SELECT id, fulfilment_backend, fulfilment_ref FROM book_requests WHERE id IN (${placeholders})`,
      )
      .all(...chunk);
    for (const row of rows) {
      result.set(row.id, { fulfilmentBackend: row.fulfilment_backend, fulfilmentRef: row.fulfilment_ref });
    }
  }
  return result;
}

/** True when another open request is tracked upstream under the same backend id. */
export function hasOtherOpenFulfilmentRef(
  db: Database.Database,
  backendId: string,
  ref: string,
  excludeId: number,
): boolean {
  const row = db
    .prepare<[string, string, number], { id: number }>(
      `
      SELECT id FROM book_requests
      WHERE fulfilment_backend = ? AND fulfilment_ref = ? AND id != ? AND status IN ('pending', 'approved')
      LIMIT 1
      `,
    )
    .get(backendId, ref, excludeId);
  return row !== undefined;
}

/** True when any row, in any state, is tracked upstream under this backend id. */
export function hasFulfilmentRef(db: Database.Database, backendId: string, ref: string): boolean {
  const row = db
    .prepare<[string, string], { id: number }>(
      'SELECT id FROM book_requests WHERE fulfilment_backend = ? AND fulfilment_ref = ? LIMIT 1',
    )
    .get(backendId, ref);
  return row !== undefined;
}

/** Deletes the row only while it is still in `expectedStatus`; false when it moved on or is gone. */
export function deleteBookRequest(
  db: Database.Database,
  id: number,
  expectedStatus: BookRequestStatus,
): boolean {
  const result = db
    .prepare<[number, BookRequestStatus]>('DELETE FROM book_requests WHERE id = ? AND status = ?')
    .run(id, expectedStatus);
  return result.changes > 0;
}

/** An open request forwarded to a fulfilment backend, with the id the backend tracks it by. */
export interface FulfilmentTrackedRequest {
  readonly id: number;
  readonly ref: string;
}

/** Open (pending or approved) requests forwarded to `backendId` that carry a tracking id. */
export function listOpenFulfilmentRequests(
  db: Database.Database,
  backendId: string,
): FulfilmentTrackedRequest[] {
  return db
    .prepare<[string], FulfilmentTrackedRequest>(
      `
      SELECT id, fulfilment_ref AS ref
      FROM book_requests
      WHERE fulfilment_backend = ?
        AND fulfilment_ref IS NOT NULL
        AND status IN ('pending', 'approved')
      ORDER BY id ASC
      `,
    )
    .all(backendId);
}

/**
 * Provider ids of every request that is still live (pending, approved or already available) for
 * the kind, from any user. A `shelfmark:` prefix on the stored id is ignored.
 */
export function listLiveBookRequestExternalIds(
  db: Database.Database,
  kind: BookRequestKind,
): Set<string> {
  const rows = db
    .prepare<[BookRequestKind], { external_id: string }>(
      `
      SELECT DISTINCT external_id
      FROM book_requests
      WHERE kind = ? AND external_id IS NOT NULL AND status IN ('pending', 'approved', 'available')
      `,
    )
    .all(kind);
  return new Set(rows.map((row) => row.external_id.replace(/^shelfmark:/, '').trim()));
}
