import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IssueProviderCapabilities, IssueProviderInfo, IssueSummary } from '@homelobby/shared';
import {
  BookOpen,
  CheckCircle2,
  Disc3,
  Film,
  Flag,
  MessageSquare,
  RotateCcw,
  type LucideIcon,
} from 'lucide-react';
import { fetchIssues, setIssueStatus } from '../../services';
import { PageFrame } from '../layout';
import { AudiobookIcon } from '../media';
import { IssueThreadPanel } from './issues/IssueThreadPanel';
import {
  ALL_DOMAINS,
  buildFilterChips,
  canOpenThread,
  canToggleStatusInList,
  filterIssues,
  findProvider,
  issueKey,
  showUnread,
} from './issues/issuesRegistry';
import {
  ListRow,
  StatusChip,
  ToolButton,
  ToolTray,
  ViewToolbar,
  toneForIssueStatus,
} from '../ui';

export interface IssuesViewProps {
  readonly active: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly isAdmin?: boolean;
}

/** Presentation-only icon hints keyed by target kind, then domain; unknown values get the generic flag. */
const KIND_ICONS: Readonly<Record<string, LucideIcon>> = {
  audiobook: AudiobookIcon,
  book: BookOpen,
};
const DOMAIN_ICONS: Readonly<Record<string, LucideIcon>> = {
  media: Film,
  music: Disc3,
  book: BookOpen,
  books: BookOpen,
};

export function iconForIssue(issue: Pick<IssueSummary, 'target'>, domain: string | null): LucideIcon {
  const byKind = issue.target ? KIND_ICONS[issue.target.kind] : undefined;
  if (byKind) return byKind;
  return (domain !== null ? DOMAIN_ICONS[domain] : undefined) ?? Flag;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export interface IssueListRowProps {
  readonly issue: IssueSummary;
  /** Domain-bearing provider info; null when the provider is no longer registered. */
  readonly provider: IssueProviderInfo | null;
  readonly isAdmin: boolean;
  readonly canToggle: boolean;
  readonly isUpdating: boolean;
  readonly onToggle: (issue: IssueSummary) => void;
  readonly expanded: boolean;
  readonly onToggleThread: () => void;
  readonly csrfToken: string | null;
  readonly onThreadStatusChange: (status: string) => void;
}

const EMPTY_CAPABILITIES: IssueProviderCapabilities = {
  create: false,
  threads: false,
  comment: false,
  setStatus: false,
  unread: false,
};

export function IssueListRow({
  issue,
  provider,
  isAdmin,
  canToggle,
  isUpdating,
  onToggle,
  expanded,
  onToggleThread,
  csrfToken,
  onThreadStatusChange,
}: IssueListRowProps): JSX.Element {
  const capabilities = provider?.capabilities ?? EMPTY_CAPABILITIES;
  const isResolved = issue.status === 'resolved';
  const statusLabel = isResolved ? 'Resolved' : 'Open';
  const DomainIcon = iconForIssue(issue, provider?.domain ?? null);
  const media = (
    <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-[3px] border border-line bg-elevated text-amber">
      <DomainIcon className="h-4 w-4" aria-hidden="true" />
    </div>
  );
  const hasThread = canOpenThread(issue, capabilities);
  const commentCount = issue.commentCount ?? 0;
  const unread = showUnread(issue);
  const showStatusTool = canToggle && canToggleStatusInList(issue, capabilities, isAdmin);
  const tools =
    hasThread || showStatusTool ? (
      <ToolTray>
        {hasThread ? (
          <ToolButton
            variant={unread ? 'accent' : 'default'}
            icon={<MessageSquare />}
            label={commentCount > 0 ? `Conversation (${commentCount})` : 'Conversation'}
            ariaExpanded={expanded}
            onClick={onToggleThread}
          />
        ) : null}
        {showStatusTool ? (
          <ToolButton
            variant={issue.status === 'open' ? 'accent' : 'default'}
            icon={issue.status === 'open' ? <CheckCircle2 /> : <RotateCcw />}
            label={issue.status === 'open' ? 'Resolve' : 'Reopen'}
            busy={isUpdating}
            onClick={() => onToggle(issue)}
          />
        ) : null}
      </ToolTray>
    ) : undefined;
  return (
    <ListRow
      media={media}
      tag={
        <span className="inline-flex items-center gap-1.5">
          <StatusChip tone="neutral" label={provider?.label ?? issue.provider} />
          <StatusChip tone="neutral" label={issue.issueType.replace(/_/g, ' ')} />
          {unread ? <StatusChip tone="attention" label="New reply" /> : null}
        </span>
      }
      title={issue.title}
      meta={
        <>
          {isAdmin && issue.reportedBy ? <span className="font-mono">{issue.reportedBy} · </span> : null}
          {formatDate(issue.createdAt)}
        </>
      }
      status={<StatusChip tone={toneForIssueStatus(issue.status)} label={statusLabel} />}
      tools={tools}
    >
      {issue.subtitle ? <p className="truncate text-xs text-amber">{issue.subtitle}</p> : null}
      <p className="text-xs text-ink-secondary">{issue.message}</p>
      {issue.adminNote ? (
        <p className="text-xs text-ink-secondary">
          <span className="font-semibold uppercase tracking-wider text-ink">Admin note: </span>
          {issue.adminNote}
        </p>
      ) : null}
      {expanded && hasThread ? (
        <IssueThreadPanel
          provider={issue.provider}
          capabilities={capabilities}
          issueId={issue.id}
          csrfToken={csrfToken}
          onStatusChange={onThreadStatusChange}
        />
      ) : null}
    </ListRow>
  );
}

export function IssuesView({
  active,
  csrfToken,
  userId,
  isAdmin = false,
}: IssuesViewProps): JSX.Element {
  const [filter, setFilter] = useState<string>(ALL_DOMAINS);
  const [issues, setIssues] = useState<readonly IssueSummary[]>([]);
  const [providers, setProviders] = useState<readonly IssueProviderInfo[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadIssues = useCallback(async (): Promise<void> => {
    if (userId === null) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchIssues();
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setIssues(res.items);
      setProviders(res.providers);
    } catch {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setIssues([]);
      setError('Unable to load reported issues right now.');
    }
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    if (!active || userId === null) return;
    void loadIssues();
  }, [active, userId, loadIssues]);

  const handleToggleStatus = useCallback(
    async (issue: IssueSummary): Promise<void> => {
      if (!csrfToken) {
        setError('Session token missing. Please reload the page.');
        return;
      }
      const nextStatus = issue.status === 'open' ? 'resolved' : 'open';
      setUpdatingKey(issueKey(issue));
      setError(null);
      setSuccessMessage(null);
      try {
        await setIssueStatus(issue.provider, issue.id, nextStatus, csrfToken);
        if (!mountedRef.current) return;
        setSuccessMessage(
          nextStatus === 'resolved' ? 'Issue marked as resolved.' : 'Issue reopened.',
        );
        await loadIssues();
      } catch (err: unknown) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to update issue status.');
        }
      } finally {
        if (mountedRef.current) setUpdatingKey(null);
      }
    },
    [csrfToken, loadIssues],
  );

  const handleThreadStatusChange = useCallback((issue: IssueSummary, status: string): void => {
    const nextStatus = status.toLowerCase() === 'resolved' ? 'resolved' : 'open';
    const key = issueKey(issue);
    setIssues((prev) => prev.map((i) => (issueKey(i) === key ? { ...i, status: nextStatus } : i)));
  }, []);

  const handleToggleThread = useCallback((issue: IssueSummary): void => {
    const key = issueKey(issue);
    setExpandedKey((prev) => (prev === key ? null : key));
    if (issue.unread !== null) {
      setIssues((prev) => prev.map((i) => (issueKey(i) === key ? { ...i, unread: false } : i)));
    }
  }, []);

  const chips = useMemo(() => buildFilterChips(providers), [providers]);
  const visible = useMemo(() => filterIssues(issues, providers, filter), [issues, providers, filter]);

  const nav = (
    <ViewToolbar
      left={
        <div className="tape-transport-bay flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter issues by domain">
          {chips.map((opt) => {
            const selected = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-active={selected ? 'true' : 'false'}
                onClick={() => setFilter(opt.id)}
                className="tape-deck-btn relative h-8 whitespace-nowrap px-3 text-micro text-ink-secondary sm:text-xs"
              >
                {selected && <span className="tape-deck-indicator" aria-hidden="true" />}
                {opt.label}
              </button>
            );
          })}
        </div>
      }
      onRefresh={() => void loadIssues()}
      refreshing={loading}
      refreshLabel="Refresh issues"
      className="pt-2"
    />
  );

  return (
    <PageFrame nav={nav} ariaLabel="Reported Issues">
      <div className="space-y-4 pb-6">
        {error && (
          <div
            role="alert"
            className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </div>
        )}
        {successMessage && (
          <div
            role="status"
            className="rounded-[4px] border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
          >
            {successMessage}
          </div>
        )}

        <div className="rounded-[4px] border border-line-subtle bg-surface px-3 py-2 text-xs text-ink-secondary">
          Issues can be reported from any movie, show, book, audiobook, or music card, or from My Requests.
        </div>

        {loading && visible.length === 0 ? (
          <div className="rounded-[4px] border border-line-subtle bg-card p-6 text-xs text-ink-secondary">
            Loading reported issues...
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-[4px] border border-line-subtle bg-card p-6 text-center">
            <p className="text-sm font-medium text-white">No issues reported</p>
            <p className="mt-1 text-xs text-ink-secondary">
              Everything looks clean.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {visible.map((issue) => {
              const key = issueKey(issue);
              const provider = findProvider(providers, issue.provider) ?? null;
              return (
                <IssueListRow
                  key={key}
                  issue={issue}
                  provider={provider}
                  isAdmin={isAdmin}
                  canToggle={csrfToken !== null && csrfToken !== ''}
                  isUpdating={updatingKey === key}
                  onToggle={(target) => void handleToggleStatus(target)}
                  expanded={expandedKey === key}
                  onToggleThread={() => handleToggleThread(issue)}
                  csrfToken={csrfToken}
                  onThreadStatusChange={(status) => handleThreadStatusChange(issue, status)}
                />
              );
            })}
          </ul>
        )}
      </div>
    </PageFrame>
  );
}
