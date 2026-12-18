import { useCallback, useEffect, useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { REQUEST_STATUS_LABELS, type RecentRequestItem } from '@homelobby/shared';
import type {
  RequestDetailSource,
  RequestMember,
  RequestMemberList,
} from '../../../detail/requestSources';
import { useHistoryLayer } from '../../../hooks/useHistoryLayer';
import { domainPresentation } from '../../../requests';
import { StatusChip, toneForRequestStatus } from '../../ui';

export interface RequestDetailViewProps {
  readonly item: RecentRequestItem;
  /** Null while loading or when the item has no member list (single requests, unknown groups). */
  readonly list: RequestMemberList | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly feedback: string | null;
  readonly requestingKey: string | null;
  readonly canRequest: boolean;
  /** Label of the optional "open in Requests" button for the group, e.g. "Open playlist". */
  readonly focusLabel: string | null;
  readonly titleId: string;
  readonly onClose: () => void;
  readonly onViewRequest: () => void;
  readonly onOpenFocus: (() => void) | null;
  readonly onRequestMember: (member: RequestMember) => void;
}

function kindLabel(item: RecentRequestItem): string {
  if (item.group !== null) {
    return item.group.kind === 'playlist' ? 'Playlist' : 'Batch';
  }
  return domainPresentation(item.domain, item.mediaType).label;
}

/** Presentational request detail: art, kind, aggregate status, members and navigation. */
export function RequestDetailView({
  item,
  list,
  loading,
  error,
  feedback,
  requestingKey,
  canRequest,
  focusLabel,
  titleId,
  onClose,
  onViewRequest,
  onOpenFocus,
  onRequestMember,
}: RequestDetailViewProps): JSX.Element {
  const PlaceholderIcon = domainPresentation(item.domain, item.mediaType).icon;
  const group = item.group;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="m-0 flex h-full w-full max-w-none flex-col overflow-hidden rounded-none border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[4px]"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <PlaceholderIcon className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            <h2
              id={titleId}
              className="truncate text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]"
            >
              {item.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close request detail"
            className="tape-deck-btn h-8 w-8 shrink-0 px-0 text-[var(--text-secondary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="modal-body-scroll min-h-0 flex-1 overflow-y-auto p-4">
          <div className="space-y-5">
            <div className="flex flex-col gap-4 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-3 sm:flex-row sm:items-center">
              <div className="aspect-square w-28 shrink-0 overflow-hidden rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] sm:w-32">
                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt={`Art for ${item.title}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-[var(--bg-surface-elevated)]">
                    <PlaceholderIcon className="h-10 w-10 text-amber/50" aria-hidden="true" />
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip tone="neutral" label={kindLabel(item)} />
                  <StatusChip
                    tone={toneForRequestStatus(item.status)}
                    label={REQUEST_STATUS_LABELS[item.status]}
                  />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    {item.title}
                  </h3>
                  {item.subtitle && (
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{item.subtitle}</p>
                  )}
                  {group !== null && (
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {group.availableCount} of {group.count} available
                    </p>
                  )}
                  {item.requestedBy && (
                    <p className="mt-0.5 font-mono text-micro text-amber/90">
                      by {item.requestedBy}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onViewRequest}
                    className="tape-deck-btn h-9 px-3 text-micro text-amber"
                  >
                    <span>View in Requests</span>
                  </button>
                  {onOpenFocus !== null && focusLabel !== null && (
                    <button
                      type="button"
                      onClick={onOpenFocus}
                      className="tape-deck-btn h-9 px-3 text-micro text-amber"
                    >
                      <span>{focusLabel}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {feedback !== null && (
              <p
                role="status"
                className="rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
              >
                {feedback}
              </p>
            )}

            {loading ? (
              <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
                Loading items...
              </div>
            ) : error !== null ? (
              <div
                role="alert"
                className="rounded-[4px] border border-status-error/40 bg-status-error/10 p-4 text-xs text-status-error"
              >
                {error}
              </div>
            ) : list !== null && list.members.length > 0 ? (
              <section aria-label="Items in this request">
                {list.summary !== null && (
                  <p className="pb-2 text-micro text-[var(--text-secondary)]" aria-live="polite">
                    {list.summary}
                  </p>
                )}
                <ul className="max-h-72 divide-y divide-[var(--border-subtle)] overflow-y-auto">
                  {list.members.map((member) => (
                    <li key={member.key} className="flex items-center gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {member.title}
                        </p>
                        {member.subtitle !== null && (
                          <p className="truncate text-micro text-[var(--text-secondary)]">
                            {member.subtitle}
                          </p>
                        )}
                      </div>
                      <StatusChip tone={member.tone} label={member.label} />
                      {canRequest && member.requestable && member.request !== null && (
                        <button
                          type="button"
                          disabled={requestingKey !== null}
                          onClick={() => onRequestMember(member)}
                          className="tape-deck-btn h-7 shrink-0 px-2 text-micro text-amber"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>{requestingKey === member.key ? '...' : 'Request'}</span>
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export interface RequestDetailModalProps {
  readonly item: RecentRequestItem;
  /** Adapter for this item's integration, or null when it has no member list. */
  readonly source: RequestDetailSource | null;
  readonly csrfToken: string | null;
  readonly onClose: () => void;
  readonly onViewRequest: () => void;
  /** Called with the source's focus target after the modal closed itself. */
  readonly onOpenFocus: (source: RequestDetailSource) => void;
}

/** Generic detail for a request group or single request; the source adapter supplies members. */
export function RequestDetailModal({
  item,
  source,
  csrfToken,
  onClose,
  onViewRequest,
  onOpenFocus,
}: RequestDetailModalProps): JSX.Element {
  useHistoryLayer(true, onClose);
  const titleId = useId();
  const [list, setList] = useState<RequestMemberList | null>(null);
  const [loading, setLoading] = useState<boolean>(source !== null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [requestingKey, setRequestingKey] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (source === null) {
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    source
      .loadMembers(item)
      .then((next) => {
        if (!cancelled) {
          setList(next);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load the items in this request.');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [source, item, reloadTick]);

  const requestMember = useCallback(
    (member: RequestMember): void => {
      if (member.request === null || csrfToken === null) {
        return;
      }
      setRequestingKey(member.key);
      setFeedback(null);
      member
        .request(csrfToken)
        .then((result) => {
          if (result.status === 'requested') {
            setList((current) =>
              current === null
                ? current
                : {
                    ...current,
                    members: current.members.map((m) =>
                      m.key === member.key
                        ? { ...m, tone: 'attention', label: 'Requested', requestable: false, request: null }
                        : m,
                    ),
                  },
            );
          } else {
            setFeedback(result.message);
            setReloadTick((tick) => tick + 1);
          }
        })
        .catch((err: unknown) => {
          setFeedback(err instanceof Error ? err.message : 'Request failed.');
        })
        .finally(() => {
          setRequestingKey(null);
        });
    },
    [csrfToken],
  );

  const hasFocus = source !== null && source.focusFor !== undefined && source.focusFor(item) !== null;

  return (
    <RequestDetailView
      item={item}
      list={list}
      loading={loading}
      error={error}
      feedback={feedback}
      requestingKey={requestingKey}
      canRequest={csrfToken !== null}
      focusLabel={hasFocus ? (source.focusLabel ?? 'Open') : null}
      titleId={titleId}
      onClose={onClose}
      onViewRequest={onViewRequest}
      onOpenFocus={hasFocus ? () => onOpenFocus(source) : null}
      onRequestMember={requestMember}
    />
  );
}
