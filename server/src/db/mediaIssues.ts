import type Database from 'better-sqlite3';
import {
  LocalMediaIssueDomainSchema,
  LocalMediaIssueStatusSchema,
  LocalMediaIssueTypeSchema,
  type AuthUser,
  type CreateLocalMediaIssueRequest,
  type LocalMediaIssueDomain,
  type LocalMediaIssueRecord,
  type LocalMediaIssueStatus,
  type LocalMediaIssueType,
  type UpdateLocalMediaIssueRequest,
} from '@homelobby/shared';

interface MediaIssueRow {
  readonly id: number;
  readonly user_id: number;
  readonly username: string;
  readonly domain: string;
  readonly media_id: string | null;
  readonly title: string;
  readonly author: string | null;
  readonly issue_type: string;
  readonly message: string;
  readonly status: string;
  readonly admin_note: string | null;
  readonly poster_url: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

function mapMediaIssueRow(row: MediaIssueRow): LocalMediaIssueRecord {
  const domainParsed = LocalMediaIssueDomainSchema.safeParse(row.domain);
  const issueTypeParsed = LocalMediaIssueTypeSchema.safeParse(row.issue_type);
  const statusParsed = LocalMediaIssueStatusSchema.safeParse(row.status);
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    domain: domainParsed.success ? domainParsed.data : 'book',
    mediaId: row.media_id,
    title: row.title,
    author: row.author,
    issueType: issueTypeParsed.success ? issueTypeParsed.data : 'other',
    message: row.message,
    status: statusParsed.success ? statusParsed.data : 'open',
    adminNote: row.admin_note,
    posterUrl: row.poster_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const MEDIA_ISSUE_SELECT = `
  SELECT
    m.id,
    m.user_id,
    u.username,
    m.domain,
    m.media_id,
    m.title,
    m.author,
    m.issue_type,
    m.message,
    m.status,
    m.admin_note,
    m.poster_url,
    m.created_at,
    m.updated_at
  FROM media_issues m
  JOIN users u ON u.id = m.user_id
`;

function getMediaIssueById(
  db: Database.Database,
  id: number,
): LocalMediaIssueRecord | null {
  const row = db
    .prepare<[number], MediaIssueRow>(
      `
      ${MEDIA_ISSUE_SELECT}
      WHERE m.id = ?
      `,
    )
    .get(id);
  return row ? mapMediaIssueRow(row) : null;
}

export function listMediaIssuesForUser(
  db: Database.Database,
  user: AuthUser,
  limit = 100,
): LocalMediaIssueRecord[] {
  if (user.role === 'admin') {
    const rows = db
      .prepare<[number], MediaIssueRow>(
        `
        ${MEDIA_ISSUE_SELECT}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ?
        `,
      )
      .all(limit);
    return rows.map(mapMediaIssueRow);
  }

  const rows = db
    .prepare<[number, number], MediaIssueRow>(
      `
      ${MEDIA_ISSUE_SELECT}
      WHERE m.user_id = ?
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ?
      `,
    )
    .all(user.id, limit);
  return rows.map(mapMediaIssueRow);
}

export function createMediaIssue(
  db: Database.Database,
  user: AuthUser,
  input: CreateLocalMediaIssueRequest,
): LocalMediaIssueRecord {
  const now = new Date().toISOString();
  const mediaId = input.mediaId && input.mediaId.length > 0 ? input.mediaId : null;
  const author = input.author && input.author.length > 0 ? input.author : null;
  const posterUrl = input.posterUrl && input.posterUrl.length > 0 ? input.posterUrl : null;

  const result = db
    .prepare<
      [
        number,
        LocalMediaIssueDomain,
        string | null,
        string,
        string | null,
        LocalMediaIssueType,
        string,
        LocalMediaIssueStatus,
        string | null,
        string | null,
        string,
        string,
      ]
    >(
      `
      INSERT INTO media_issues (
        user_id,
        domain,
        media_id,
        title,
        author,
        issue_type,
        message,
        status,
        admin_note,
        poster_url,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    )
    .run(
      user.id,
      input.domain,
      mediaId,
      input.title,
      author,
      input.issueType,
      input.message,
      'open',
      null,
      posterUrl,
      now,
      now,
    );

  const inserted = getMediaIssueById(db, Number(result.lastInsertRowid));
  if (!inserted) {
    throw new Error('Failed to create media issue');
  }
  return inserted;
}

export function updateMediaIssueStatus(
  db: Database.Database,
  id: number,
  input: UpdateLocalMediaIssueRequest,
): LocalMediaIssueRecord | null {
  const existing = getMediaIssueById(db, id);
  if (!existing) {
    return null;
  }

  const now = new Date().toISOString();
  const nextAdminNote =
    input.adminNote === undefined
      ? existing.adminNote
      : input.adminNote !== null && input.adminNote.length > 0
        ? input.adminNote
        : null;

  db.prepare<[LocalMediaIssueStatus, string | null, string, number]>(
    `
    UPDATE media_issues
    SET status = ?, admin_note = ?, updated_at = ?
    WHERE id = ?
    `,
  ).run(input.status, nextAdminNote, now, id);

  return getMediaIssueById(db, id);
}
