import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { IssueComment, IssueProviderCapabilities, IssueThreadResponse } from '@homelobby/shared';
import { CheckCircle2, RotateCcw, Send } from 'lucide-react';
import {
  ApiError,
  fetchIssueThread,
  postIssueComment,
  setIssueStatus,
} from '../../../services';
import { StatusChip, ToolButton, ToolTray } from '../../ui';

export interface IssueThreadPanelProps {
  readonly provider: string;
  readonly capabilities: IssueProviderCapabilities;
  readonly issueId: string;
  readonly csrfToken: string | null;
  readonly onStatusChange?: (status: string) => void;
}

export interface IssueThreadBodyProps {
  readonly thread: IssueThreadResponse;
  readonly draft: string;
  readonly posting: boolean;
  readonly changingStatus?: boolean;
  readonly canSend: boolean;
  /** Provider capabilities; both default to enabled. */
  readonly canComment?: boolean;
  readonly canSetStatus?: boolean;
  readonly error: string | null;
  readonly onDraftChange: (value: string) => void;
  readonly onSend: () => void;
  readonly onStatusToggle: (status: 'open' | 'resolved') => void;
}

function formatCommentDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function authorLabel(comment: IssueComment): string {
  if (comment.mine) return 'You';
  return comment.authorName ?? 'Staff';
}

export function IssueThreadBody({
  thread,
  draft,
  posting,
  changingStatus = false,
  canSend,
  canComment = true,
  canSetStatus = true,
  error,
  onDraftChange,
  onSend,
  onStatusToggle,
}: IssueThreadBodyProps): JSX.Element {
  const textareaId = useId();
  return (
    <div className="mt-2 space-y-2 border-t border-line-subtle pt-2">
      {thread.comments.length === 0 ? (
        <p className="text-xs text-ink-secondary">No replies yet.</p>
      ) : (
        <ol className="space-y-1.5">
          {thread.comments.map((comment) => (
            <li
              key={comment.id}
              className={`rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 ${
                comment.isStaff ? 'border-l-2 border-l-amber/60' : ''
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-secondary">
                <span className="font-semibold text-white">{authorLabel(comment)}</span>
                {comment.isStaff ? <StatusChip tone="info" label="Staff" /> : null}
                <span className="font-mono">{formatCommentDate(comment.createdAt)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-xs text-ink">{comment.body}</p>
            </li>
          ))}
        </ol>
      )}

      {error ? (
        <div
          role="alert"
          className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      ) : null}

      {canComment ? (
        <div>
          <label htmlFor={textareaId} className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary">
            Reply
          </label>
          <textarea
            id={textareaId}
            name="issue-reply"
            rows={3}
            maxLength={2000}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
          />
        </div>
      ) : null}
      <ToolTray>
        {canSetStatus && thread.canClose ? (
          <ToolButton
            icon={<CheckCircle2 />}
            label="Close issue"
            busy={changingStatus}
            onClick={() => onStatusToggle('resolved')}
          />
        ) : null}
        {canSetStatus && thread.canReopen ? (
          <ToolButton
            icon={<RotateCcw />}
            label="Reopen"
            busy={changingStatus}
            onClick={() => onStatusToggle('open')}
          />
        ) : null}
        {canComment ? (
          <ToolButton
            variant="accent"
            icon={<Send />}
            label="Send"
            busy={posting}
            busyLabel="Sending"
            disabled={!canSend}
            onClick={onSend}
          />
        ) : null}
      </ToolTray>
    </div>
  );
}

export function IssueThreadPanel({
  provider,
  capabilities,
  issueId,
  csrfToken,
  onStatusChange,
}: IssueThreadPanelProps): JSX.Element {
  const [thread, setThread] = useState<IssueThreadResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [changingStatus, setChangingStatus] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setThread(null);
    setLoadError(null);
    fetchIssueThread(provider, issueId)
      .then((res) => {
        if (!cancelled) setThread(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load the conversation.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [provider, issueId]);

  const handleSend = useCallback((): void => {
    const body = draft.trim();
    if (!csrfToken || body.length === 0) return;
    setPosting(true);
    setActionError(null);
    postIssueComment(provider, issueId, body, csrfToken)
      .then((comment) => {
        if (!mountedRef.current) return;
        setThread((prev) => (prev ? { ...prev, comments: [...prev.comments, comment] } : prev));
        setDraft('');
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setActionError(
          err instanceof ApiError && err.status === 429
            ? 'This issue has reached its comment limit.'
            : "Couldn't send your reply. Try again.",
        );
      })
      .finally(() => {
        if (mountedRef.current) setPosting(false);
      });
  }, [csrfToken, draft, issueId, provider]);

  const handleStatusToggle = useCallback(
    (status: 'open' | 'resolved'): void => {
      if (!csrfToken) return;
      setChangingStatus(true);
      setActionError(null);
      setIssueStatus(provider, issueId, status, csrfToken)
        .then((next) => {
          if (!mountedRef.current) return;
          setThread(next);
          onStatusChange?.(next.status);
        })
        .catch(() => {
          if (mountedRef.current) setActionError("Couldn't update the issue status. Try again.");
        })
        .finally(() => {
          if (mountedRef.current) setChangingStatus(false);
        });
    },
    [csrfToken, issueId, onStatusChange, provider],
  );

  if (loadError) {
    return (
      <div
        role="alert"
        className="mt-2 rounded-[4px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
      >
        {loadError}
      </div>
    );
  }
  if (!thread) {
    return <p className="mt-2 text-xs text-ink-secondary">Loading conversation…</p>;
  }
  return (
    <IssueThreadBody
      thread={thread}
      draft={draft}
      posting={posting}
      changingStatus={changingStatus}
      canComment={capabilities.comment}
      canSetStatus={capabilities.setStatus}
      canSend={csrfToken !== null && csrfToken !== '' && draft.trim().length > 0}
      error={actionError}
      onDraftChange={setDraft}
      onSend={handleSend}
      onStatusToggle={handleStatusToggle}
    />
  );
}
