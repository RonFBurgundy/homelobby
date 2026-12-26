import type Database from 'better-sqlite3';

export interface IssueTargetHintInput {
  readonly provider: string;
  readonly issueId: string;
  readonly childKind: string;
  readonly childId: string;
  readonly parentKind: string | null;
  readonly parentId: string | null;
  readonly posterUrl: string | null;
}

export interface IssueTargetHint {
  readonly issueId: string;
  readonly childKind: string;
  readonly childId: string;
  readonly parentKind: string | null;
  readonly parentId: string | null;
  readonly posterUrl: string | null;
}

interface HintRow {
  issue_id: string;
  child_kind: string;
  child_id: string;
  parent_kind: string | null;
  parent_id: string | null;
  poster_url: string | null;
}

const CHUNK = 500;

export function saveIssueTargetHint(db: Database.Database, input: IssueTargetHintInput): void {
  db.prepare(
    `INSERT OR REPLACE INTO issue_target_hints
       (provider, issue_id, child_kind, child_id, parent_kind, parent_id, poster_url, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.provider,
    input.issueId,
    input.childKind,
    input.childId,
    input.parentKind,
    input.parentId,
    input.posterUrl,
    new Date().toISOString(),
  );
}

export function listIssueTargetHints(
  db: Database.Database,
  provider: string,
  issueIds: readonly string[],
): Map<string, IssueTargetHint> {
  const out = new Map<string, IssueTargetHint>();
  for (let i = 0; i < issueIds.length; i += CHUNK) {
    const chunk = issueIds.slice(i, i + CHUNK);
    if (chunk.length === 0) continue;
    const rows = db
      .prepare(
        `SELECT issue_id, child_kind, child_id, parent_kind, parent_id, poster_url
           FROM issue_target_hints
          WHERE provider = ? AND issue_id IN (${chunk.map(() => '?').join(',')})`,
      )
      .all(provider, ...chunk) as HintRow[];
    for (const r of rows) {
      out.set(r.issue_id, {
        issueId: r.issue_id,
        childKind: r.child_kind,
        childId: r.child_id,
        parentKind: r.parent_kind,
        parentId: r.parent_id,
        posterUrl: r.poster_url,
      });
    }
  }
  return out;
}
