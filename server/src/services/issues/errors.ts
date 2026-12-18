import { IssueProviderError } from './types.js';

function upstreamStatus(err: unknown): number | null {
  if (err instanceof Error && 'status' in err) {
    const status = (err as Error & { status?: unknown }).status;
    return typeof status === 'number' ? status : null;
  }
  return null;
}

/** Maps a thread/comment/status failure to the HTTP response sent to the client. */
export function mapIssueError(err: unknown): { code: number; error: string } {
  if (err instanceof IssueProviderError) return { code: err.code, error: err.message };
  const status = upstreamStatus(err);
  if (status === 404) return { code: 404, error: 'Issue not found' };
  if (status === 429) return { code: 429, error: 'Comment limit reached' };
  if (status === 409) return { code: 409, error: 'Issue state conflict' };
  return { code: 502, error: 'Unable to reach issue provider' };
}
