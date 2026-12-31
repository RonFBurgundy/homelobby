import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isRenderableIssuePoster,
  type IssueProviderCapabilities,
  type IssueProviderInfo,
  type IssueSummary,
} from '@homelobby/shared';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Disc3,
  Film,
  MessageSquare,
  RotateCcw,
  type LucideIcon,
} from 'lucide-react';
import { RowActions, useOpenTitleDetail } from '../../actions';
import type { TitleActionTarget } from '../../actions';
import {
  DetailHost,
  createDefaultDetailRegistry,
  useDetailHost,
} from '../../detail';
import { fetchIssues, setIssueStatus } from '../../services';
import { useFeatureAvailable } from '../../features/FeaturesContext';
import { PageFrame } from '../layout';
import { AudiobookIcon, ReportIssueModal } from '../media';
import { IssueThreadPanel } from './issues/IssueThreadPanel';
import { ReportTargetPicker } from './issues/ReportTargetPicker';
import { issueTargetRefs } from './issues/targetRefs';
import {
  ALL_DOMAINS,
  buildFilterChips,
  canOpenThread,
  canToggleStatusInList,
  filterIssues,
  findProvider,
  issueKey,
  showUnread,
  type ReportIssueDescriptor,
} from './issues/issuesRegistry';
import {
  ListRow,
  NoMatches,
  SearchField,
  StatusChip,
  ToolButton,
  ToolTray,
  ViewOptionsGroup,
  ViewOptionsPills,
  ViewToolbar,
  toneForIssueStatus,
  useToast,
} from '../ui';
import { formatDate, keepInView, matchesQuery } from '../../lib';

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
  return (domain !== null ? DOMAIN_ICONS[domain] : undefined) ?? AlertTriangle;
}

export function applyIssueStatusUpdate(
  issues: readonly IssueSummary[],
  key: string,
  status: string,
): readonly IssueSummary[] {
  const nextStatus = status.toLowerCase() === 'resolved' ? 'resolved' : 'open';
  return issues.map((i) => (issueKey(i) === key ? { ...i, status: nextStatus } : i));
}

/** Row target for an issue whose title has a window; every row action then comes from the shared registry. */
export function issueTitleTarget(issue: IssueSummary): TitleActionTarget | null {
  const detailRef = issueTargetRefs.resolve(issue);
  if (detailRef === null || issue.target === null) return null;
  return {
    integration: issue.provider,
    kind: issue.target.kind,
    id: issue.target.id,
    title: issue.title,
    subtitle: issue.subtitle ?? null,
    detailRef,
    linkRef: null,
    payload: issue,
  };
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
  readonly onOpenTitle?: (issue: IssueSummary) => void;
  readonly rowRef?: (el: HTMLLIElement | null) => void;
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
  onOpenTitle,
  rowRef,
}: IssueListRowProps): JSX.Element {
  const capabilities = provider?.capabilities ?? EMPTY_CAPABILITIES;
  const isResolved = issue.status === 'resolved';
  const statusLabel = isResolved ? 'Resolved' : 'Open';
  const DomainIcon = iconForIssue(issue, provider?.domain ?? null);
  const canOpenTitle = issueTargetRefs.resolve(issue) !== null && onOpenTitle !== undefined;
  const [posterFailed, setPosterFailed] = useState<boolean>(false);
  useEffect(() => {
    setPosterFailed(false);
  }, [issue.posterUrl]);
  const posterUrl =
    typeof issue.posterUrl === 'string' && isRenderableIssuePoster(issue.posterUrl)
      ? issue.posterUrl
      : null;
  const mediaTile =
    posterUrl !== null && !posterFailed ? (
      <img
        src={posterUrl}
        alt={issue.title}
        width={40}
        height={56}
        loading="lazy"
        decoding="async"
        onError={() => setPosterFailed(true)}
        className="h-14 w-10 shrink-0 rounded-ctl border border-line object-cover"
      />
    ) : (
      <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-ctl border border-line bg-elevated text-amber">
        <DomainIcon className="h-4 w-4" aria-hidden="true" />
      </div>
    );
  const media = canOpenTitle ? (
    <button
      type="button"
      aria-label={`Open ${issue.title}`}
      onClick={() => onOpenTitle(issue)}
      className="block shrink-0 rounded-ctl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
    >
      {mediaTile}
    </button>
  ) : (
    mediaTile
  );
  const titleNode = canOpenTitle ? (
    <button
      type="button"
      onClick={() => onOpenTitle(issue)}
      className="max-w-full rounded-ctl text-left transition-colors hover:text-amber focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
    >
      <span className="line-clamp-2 break-words">{issue.title}</span>
    </button>
  ) : (
    issue.title
  );
  const hasThread = canOpenThread(issue, capabilities);
  const commentCount = issue.commentCount ?? 0;
  const unread = showUnread(issue);
  const showStatusTool = canToggle && canToggleStatusInList(issue, capabilities, isAdmin);
  const titleTarget = issueTitleTarget(issue);
  const ownTools =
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
    ) : null;
  const tools =
    titleTarget !== null || ownTools !== null ? (
      <div className="flex flex-wrap items-center gap-2">
        {titleTarget !== null ? <RowActions target={titleTarget} /> : null}
        {ownTools}
      </div>
    ) : undefined;
  return (
    <li ref={rowRef}>
      <ListRow
        as="div"
        wrapTitle
        media={media}
        tag={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <StatusChip tone="neutral" label={provider?.label ?? issue.provider} />
            <StatusChip tone="neutral" label={issue.issueType.replace(/_/g, ' ')} />
            {unread ? <StatusChip tone="attention" label="New reply" /> : null}
          </span>
        }
        title={titleNode}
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
    </li>
  );
}

export function IssuesView({
  active,
  csrfToken,
  userId,
  isAdmin = false,
}: IssuesViewProps): JSX.Element {
  const toast = useToast();
  const [filter, setFilter] = useState<string>(ALL_DOMAINS);
  const [issues, setIssues] = useState<readonly IssueSummary[]>([]);
  const [providers, setProviders] = useState<readonly IssueProviderInfo[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [reportTarget, setReportTarget] = useState<ReportIssueDescriptor | null>(null);
  const issuesAvailable = useFeatureAvailable('issues');
  const canReport = issuesAvailable && csrfToken !== null && csrfToken !== '';
  const appOpenDetail = useOpenTitleDetail();
  const localDetailHost = useDetailHost();
  const openDetail = appOpenDetail ?? localDetailHost.openDetail;
  const [query, setQuery] = useState<string>('');

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const issuesRef = useRef<readonly IssueSummary[]>(issues);
  issuesRef.current = issues;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());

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
    setLoadError(null);
    try {
      const res = await fetchIssues();
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setIssues(res.items);
      setProviders(res.providers);
    } catch {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      if (issuesRef.current.length > 0) {
        toast.error('Unable to load reported issues right now.');
      } else {
        setLoadError('Unable to load reported issues right now.');
      }
    }
    if (mountedRef.current && seq === loadSeqRef.current) {
      setLoading(false);
    }
  }, [userId, toast]);

  useEffect(() => {
    if (!active || userId === null) return;
    void loadIssues();
  }, [active, userId, loadIssues]);

  const handleToggleStatus = useCallback(
    async (issue: IssueSummary): Promise<void> => {
      if (!csrfToken) {
        toast.error('Session token missing. Please reload the page.');
        return;
      }
      const nextStatus = issue.status === 'open' ? 'resolved' : 'open';
      const key = issueKey(issue);
      setUpdatingKey(key);
      try {
        const updated = await setIssueStatus(issue.provider, issue.id, nextStatus, csrfToken);
        if (!mountedRef.current) return;
        setIssues((prev) => applyIssueStatusUpdate(prev, key, updated.status));
        toast.success(
          nextStatus === 'resolved' ? 'Issue marked as resolved.' : 'Issue reopened.',
        );
      } catch (err: unknown) {
        if (mountedRef.current) {
          toast.error(err instanceof Error ? err.message : 'Failed to update issue status.');
        }
      } finally {
        if (mountedRef.current) setUpdatingKey(null);
      }
    },
    [csrfToken, toast],
  );

  const handleThreadStatusChange = useCallback((issue: IssueSummary, status: string): void => {
    const key = issueKey(issue);
    setIssues((prev) => applyIssueStatusUpdate(prev, key, status));
  }, []);

  const setRowRef = useCallback((key: string, el: HTMLLIElement | null): void => {
    if (el) rowRefs.current.set(key, el);
    else rowRefs.current.delete(key);
  }, []);

  const handleToggleThread = useCallback((issue: IssueSummary): void => {
    const key = issueKey(issue);
    keepInView(rowRefs.current.get(key) ?? null, () => {
      setExpandedKey((prev) => (prev === key ? null : key));
      if (issue.unread !== null) {
        setIssues((prev) => prev.map((i) => (issueKey(i) === key ? { ...i, unread: false } : i)));
      }
    });
  }, []);

  const chips = useMemo(() => buildFilterChips(providers), [providers]);
  const visible = useMemo(() => filterIssues(issues, providers, filter), [issues, providers, filter]);
  const matching = visible.filter((issue) =>
    matchesQuery(query, [issue.title, issue.subtitle, issue.reportedBy, issue.message]),
  );
  const searching = query.trim() !== '';
  const changeQuery = (next: string): void => {
    setQuery(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };
  const detailRegistry = useMemo(
    () =>
      appOpenDetail === null
        ? createDefaultDetailRegistry({
            onChanged: () => {
              void loadIssues();
            },
          })
        : null,
    [appOpenDetail, loadIssues],
  );

  const nav = (
    <ViewToolbar
      fill
      filtersActiveCount={filter !== ALL_DOMAINS ? 1 : 0}
      filtersState={chips.length > 1 ? 'ready' : loading ? 'loading' : 'empty'}
      filters={
        <ViewOptionsGroup title="Show">
          <ViewOptionsPills
            items={chips.map((opt) => ({ id: opt.id, label: opt.label }))}
            activeId={filter}
            onSelect={(id) => {
              setFilter(id);
              if (bodyRef.current) bodyRef.current.scrollTop = 0;
            }}
            ariaLabel="Filter issues by domain"
          />
        </ViewOptionsGroup>
      }
      right={
        <>
          <SearchField
            name="issueSearch"
            label="Search issues"
            placeholder="Search issues…"
            value={query}
            onChange={changeQuery}
          />
          {canReport ? (
            <ToolButton
              variant="accent"
              icon={<AlertTriangle />}
              label="Report an issue"
              onClick={() => setPickerOpen(true)}
            />
          ) : null}
        </>
      }
      onRefresh={() => void loadIssues()}
      refreshing={loading}
      refreshLabel="Refresh issues"
      className="pt-2"
    />
  );

  return (
    <PageFrame nav={nav} bodyRef={bodyRef} ariaLabel="Reported issues">
      <div className="space-y-4 pb-6">
        {loadError && visible.length === 0 && (
          <div
            role="alert"
            className="rounded-card border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {loadError}
          </div>
        )}

        {loading && visible.length === 0 ? (
          <div
            aria-busy="true"
            aria-label="Loading reported issues"
            className="min-h-[16rem] space-y-2"
          >
            <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
            <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
            <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
          </div>
        ) : matching.length === 0 && searching ? (
          <NoMatches onClear={() => changeQuery('')} />
        ) : visible.length === 0 ? (
          <div className="rounded-card border border-line-subtle bg-card p-6 text-center">
            <p className="text-sm font-medium text-ink">No issues reported</p>
            <p className="mt-1 text-xs text-ink-secondary">
              Everything looks clean.
            </p>
            <p className="mt-1 text-xs text-ink-secondary">
              Report an issue from any title&apos;s window, from My Requests, or with Report an issue above.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {matching.map((issue) => {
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
                  onOpenTitle={(targetIssue) => {
                    const ref = issueTargetRefs.resolve(targetIssue);
                    if (ref) openDetail(ref);
                  }}
                  rowRef={(el) => setRowRef(key, el)}
                />
              );
            })}
          </ul>
        )}
      </div>
      <ReportTargetPicker
        open={pickerOpen}
        providers={providers}
        onClose={() => setPickerOpen(false)}
        onPick={(descriptor) => {
          setPickerOpen(false);
          setReportTarget(descriptor);
        }}
      />
      <ReportIssueModal
        open={reportTarget !== null}
        descriptor={reportTarget}
        providers={providers}
        csrfToken={csrfToken}
        onClose={() => setReportTarget(null)}
        onSubmitted={() => void loadIssues()}
      />
      {detailRegistry !== null ? (
        <DetailHost
          registry={detailRegistry}
          state={localDetailHost}
          csrfToken={csrfToken}
          isAdmin={isAdmin}
          onNavigate={() => undefined}
        />
      ) : null}
    </PageFrame>
  );
}
