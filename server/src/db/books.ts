import type Database from 'better-sqlite3';
import { warnCorruptValue } from './corruptData.js';
import { z } from 'zod';
import {
  BookDownloadFormatSchema,
  BookFormatSchema,
  type BookActivityResponse,
  type BookBookmark,
  type BookDownloadFormat,
  type BookDownloadRecord,
  type BookFormat,
  type CreateEreaderDeviceRequest,
  type EreaderDevice,
  type UpdateEreaderDeviceRequest,
  type UpsertBookBookmarkRequest,
} from '@homelobby/shared';

const AuthorsDbSchema = z.array(z.string());
const FormatsDbSchema = z.array(BookDownloadFormatSchema);

interface BookmarkRow {
  readonly book_id: number;
  readonly title: string;
  readonly authors: string;
  readonly has_cover: number;
  readonly formats: string;
  readonly created_at: string;
}

interface DownloadRow {
  readonly id: number;
  readonly book_id: number;
  readonly title: string;
  readonly authors: string;
  readonly format: string;
  readonly downloaded_at: string;
}

function parseAuthors(raw: string, table: string, rowId: string | number): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = AuthorsDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue(table, 'authors', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue(table, 'authors', rowId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

function parseFormats(raw: string, table: string, rowId: string | number): BookDownloadFormat[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = FormatsDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue(table, 'formats', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue(table, 'formats', rowId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

function mapBookmark(row: BookmarkRow): BookBookmark {
  return {
    bookId: row.book_id,
    title: row.title,
    authors: parseAuthors(row.authors, 'book_bookmarks', row.book_id),
    hasCover: row.has_cover === 1,
    formats: parseFormats(row.formats, 'book_bookmarks', row.book_id),
    createdAt: row.created_at,
  };
}

function mapDownload(row: DownloadRow): BookDownloadRecord | null {
  const formatParsed = BookFormatSchema.safeParse(row.format);
  if (!formatParsed.success) {
    return null;
  }
  return {
    id: row.id,
    bookId: row.book_id,
    title: row.title,
    authors: parseAuthors(row.authors, 'book_downloads', row.id),
    format: formatParsed.data,
    downloadedAt: row.downloaded_at,
  };
}

export function getBookActivityForUser(
  db: Database.Database,
  userId: number,
  downloadLimit = 50,
): BookActivityResponse {
  const bookmarkRows = db
    .prepare<[number], BookmarkRow>(
      `
      SELECT book_id, title, authors, has_cover, formats, created_at
      FROM book_bookmarks
      WHERE user_id = ?
      ORDER BY created_at DESC
      `,
    )
    .all(userId);

  const downloadRows = db
    .prepare<[number, number], DownloadRow>(
      `
      SELECT id, book_id, title, authors, format, downloaded_at
      FROM book_downloads
      WHERE user_id = ?
      ORDER BY downloaded_at DESC, id DESC
      LIMIT ?
      `,
    )
    .all(userId, downloadLimit);

  const downloads: BookDownloadRecord[] = [];
  for (const row of downloadRows) {
    const mapped = mapDownload(row);
    if (mapped) {
      downloads.push(mapped);
    }
  }

  return {
    bookmarks: bookmarkRows.map(mapBookmark),
    downloads,
  };
}

export function upsertBookBookmark(
  db: Database.Database,
  userId: number,
  input: UpsertBookBookmarkRequest,
): BookBookmark {
  const now = new Date().toISOString();
  const row = db
    .prepare<[number, number, string, string, number, string, string], BookmarkRow>(
      `
      INSERT INTO book_bookmarks (
        user_id,
        book_id,
        title,
        authors,
        has_cover,
        formats,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, book_id) DO UPDATE SET
        title = excluded.title,
        authors = excluded.authors,
        has_cover = excluded.has_cover,
        formats = excluded.formats
      RETURNING book_id, title, authors, has_cover, formats, created_at
      `,
    )
    .get(
      userId,
      input.bookId,
      input.title,
      JSON.stringify(input.authors),
      input.hasCover ? 1 : 0,
      JSON.stringify(input.formats),
      now,
    );

  if (!row) {
    throw new Error('Failed to save book bookmark');
  }
  return mapBookmark(row);
}

export function removeBookBookmark(
  db: Database.Database,
  userId: number,
  bookId: number,
): boolean {
  const result = db
    .prepare<[number, number]>(
      'DELETE FROM book_bookmarks WHERE user_id = ? AND book_id = ?',
    )
    .run(userId, bookId);
  return result.changes > 0;
}

export function recordBookDownload(
  db: Database.Database,
  params: {
    readonly userId: number;
    readonly bookId: number;
    readonly title: string;
    readonly authors: readonly string[];
    readonly format: BookFormat;
  },
): BookDownloadRecord {
  const now = new Date().toISOString();
  const row = db
    .prepare<[number, number, string, string, BookFormat, string], DownloadRow>(
      `
      INSERT INTO book_downloads (
        user_id,
        book_id,
        title,
        authors,
        format,
        downloaded_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id, book_id, title, authors, format, downloaded_at
      `,
    )
    .get(
      params.userId,
      params.bookId,
      params.title,
      JSON.stringify(params.authors),
      params.format,
      now,
    );

  const mapped = row ? mapDownload(row) : null;
  if (!mapped) {
    throw new Error('Failed to record book download');
  }
  return mapped;
}

const MAX_EREADER_DEVICES_PER_USER = 10;

interface EreaderDeviceRow {
  readonly id: number;
  readonly label: string;
  readonly email: string;
  readonly is_default: number;
  readonly created_at: string;
}

function mapEreaderDevice(row: EreaderDeviceRow): EreaderDevice {
  return {
    id: row.id,
    label: row.label,
    email: row.email,
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
  };
}

export function listEreaderDevicesForUser(
  db: Database.Database,
  userId: number,
): EreaderDevice[] {
  const rows = db
    .prepare<[number], EreaderDeviceRow>(
      `
      SELECT id, label, email, is_default, created_at
      FROM user_ereader_devices
      WHERE user_id = ?
      ORDER BY is_default DESC, id ASC
      `,
    )
    .all(userId);
  return rows.map(mapEreaderDevice);
}

export function getEreaderDeviceForUser(
  db: Database.Database,
  userId: number,
  deviceId: number,
): EreaderDevice | null {
  const row = db
    .prepare<[number, number], EreaderDeviceRow>(
      `
      SELECT id, label, email, is_default, created_at
      FROM user_ereader_devices
      WHERE id = ? AND user_id = ?
      `,
    )
    .get(deviceId, userId);
  return row ? mapEreaderDevice(row) : null;
}

export function createEreaderDevice(
  db: Database.Database,
  userId: number,
  input: CreateEreaderDeviceRequest,
): EreaderDevice {
  const createTx = db.transaction((): EreaderDevice => {
    const countRow = db
      .prepare<[number], { count: number }>(
        'SELECT COUNT(*) AS count FROM user_ereader_devices WHERE user_id = ?',
      )
      .get(userId);
    const existingCount = countRow?.count ?? 0;
    if (existingCount >= MAX_EREADER_DEVICES_PER_USER) {
      throw new Error('Maximum of 10 e-reader devices reached');
    }

    const shouldBeDefault = input.isDefault || existingCount === 0;
    if (shouldBeDefault) {
      db.prepare<[number]>(
        'UPDATE user_ereader_devices SET is_default = 0 WHERE user_id = ?',
      ).run(userId);
    }

    const now = new Date().toISOString();
    const row = db
      .prepare<[number, string, string, number, string], EreaderDeviceRow>(
        `
        INSERT INTO user_ereader_devices (
          user_id,
          label,
          email,
          is_default,
          created_at
        )
        VALUES (?, ?, ?, ?, ?)
        RETURNING id, label, email, is_default, created_at
        `,
      )
      .get(userId, input.label, input.email, shouldBeDefault ? 1 : 0, now);

    if (!row) {
      throw new Error('Failed to create e-reader device');
    }
    return mapEreaderDevice(row);
  });

  return createTx();
}

export function updateEreaderDevice(
  db: Database.Database,
  userId: number,
  deviceId: number,
  input: UpdateEreaderDeviceRequest,
): EreaderDevice | null {
  const updateTx = db.transaction((): EreaderDevice | null => {
    const existing = db
      .prepare<[number, number], EreaderDeviceRow>(
        `
        SELECT id, label, email, is_default, created_at
        FROM user_ereader_devices
        WHERE id = ? AND user_id = ?
        `,
      )
      .get(deviceId, userId);

    if (!existing) {
      return null;
    }

    if (input.isDefault === true) {
      db.prepare<[number]>(
        'UPDATE user_ereader_devices SET is_default = 0 WHERE user_id = ?',
      ).run(userId);
    }

    const nextLabel = input.label !== undefined ? input.label : existing.label;
    const nextEmail = input.email !== undefined ? input.email : existing.email;
    const nextDefault =
      input.isDefault !== undefined ? (input.isDefault ? 1 : 0) : existing.is_default;

    const updated = db
      .prepare<[string, string, number, number, number], EreaderDeviceRow>(
        `
        UPDATE user_ereader_devices
        SET label = ?, email = ?, is_default = ?
        WHERE id = ? AND user_id = ?
        RETURNING id, label, email, is_default, created_at
        `,
      )
      .get(nextLabel, nextEmail, nextDefault, deviceId, userId);

    return updated ? mapEreaderDevice(updated) : null;
  });

  return updateTx();
}

export function deleteEreaderDevice(
  db: Database.Database,
  userId: number,
  deviceId: number,
): boolean {
  const result = db
    .prepare<[number, number]>(
      'DELETE FROM user_ereader_devices WHERE id = ? AND user_id = ?',
    )
    .run(deviceId, userId);
  return result.changes > 0;
}
