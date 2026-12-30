import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { REQUEST_STATUS_LABELS, type RecentRequestItem } from '@homelobby/shared';
import type {
  RequestDetailSource,
  RequestMember,
  RequestMemberList,
} from '../../../detail/requestSources';
import { domainPresentation } from '../../../requests';
import { TitleToolRow, requestItemActionTarget } from '../../../actions';
import { Modal, StatusChip, toneForRequestStatus, useToast } from '../../ui';

export interface RequestDetailViewProps {
  readonly item: RecentRequestItem;
  /** Null while loading or when the item has no member list (single requests, unknown groups). */
  readonly list: RequestMemberList | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly feedback: string | null;
  readonly requestingKey: string | null;
  readonly canRequest: boolean;
  readonly csrfToken?: string | null;
  /** Label of the optional "open in Requests" button for the group, e.g. "Open playlist". */
  readonly focusLabel: string | null;
  readonly onClose: () => void;
  /** Called after this request was cancelled, before the window closes. */
  readonly onChanged?: () => void;
  /** Called when only part of a grouped request was cancelled; the window stays open. */
  readonly onPartialCancel?: () => void;
  readonly onViewRequest?: () => void;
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
  csrfToken = null,
  focusLabel,
  onClose,
  onChanged,
  onPartialCancel,
  onViewRequest,
  onOpenFocus,
  onRequestMember,
}: RequestDetailViewProps): JSX.Element {
  const PlaceholderIcon = domainPresentation(item.domain, item.mediaType).icon;
  const group = item.group;
  const actionTarget = useMemo(
    () =>
      requestItemActionTarget(item, {
        ...(onViewRequest ? { onViewRequest } : {}),
        ...(onOpenFocus !== null && focusLabel !== null
          ? { onOpenFocus, focusLabel }
          : {}),
        onCancelled: () => {
          onChanged?.();
          onClose();
        },
        ...(onPartialCancel ? { onPartialCancel } : {}),
      }),
    [item, onViewRequest, onOpenFocus, focusLabel, onClose, onChanged, onPartialCancel],
  );
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={item.title}
      titleIcon={<PlaceholderIcon className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />}
      closeLabel="Close request detail"
    >
          <div className="space-y-5">
            <div className="flex flex-col gap-4 rounded-card border border-line bg-card p-3 sm:flex-row sm:items-center">
              <div className="aspect-square w-28 shrink-0 overflow-hidden rounded-ctl border border-line-subtle bg-surface sm:w-32">
                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt={`Art for ${item.title}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-elevated">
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
                  <h3 className="text-base font-semibold text-ink">
                    {item.title}
                  </h3>
                  {item.subtitle && (
                    <p className="mt-0.5 text-xs text-ink-secondary">{item.subtitle}</p>
                  )}
                  {group !== null && (
                    <p className="mt-0.5 text-xs text-ink-secondary">
                      {group.availableCount} of {group.count} available
                    </p>
                  )}
                  {item.requestedBy && (
                    <p className="mt-0.5 font-mono text-micro text-amber/90">
                      by {item.requestedBy}
                    </p>
                  )}
                </div>
                <TitleToolRow target={actionTarget} csrfToken={csrfToken} className="pt-1" />
              </div>
            </div>

            {feedback !== null && (
              <p
                role="status"
                className="rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
              >
                {feedback}
              </p>
            )}

            {loading && list === null ? (
              <div
                aria-busy="true"
                aria-label="Loading items"
                className="min-h-[10rem] space-y-2 rounded-card border border-line bg-card p-3"
              >
                <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
                <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
                <div className="h-9 animate-pulse rounded-ctl bg-elevated" />
              </div>
            ) : error !== null && list === null ? (
              <div
                role="alert"
                className="rounded-card border border-status-error/40 bg-status-error/10 p-4 text-xs text-status-error"
              >
                {error}
              </div>
            ) : list !== null && list.members.length > 0 ? (
              <section aria-label="Items in this request" aria-busy={loading ? 'true' : undefined}>
                {list.summary !== null && (
                  <p className="pb-2 text-micro text-ink-secondary" aria-live="polite">
                    {list.summary}
                  </p>
                )}
                <ul className="max-h-72 divide-y divide-line-subtle overflow-y-auto">
                  {list.members.map((member) => (
                    <li key={member.key} className="flex items-center gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-ink">
                          {member.title}
                        </p>
                        {member.subtitle !== null && (
                          <p className="truncate text-micro text-ink-secondary">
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
                          <span>{requestingKey === member.key ? '…' : 'Request'}</span>
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
    </Modal>
  );
}

export interface RequestDetailModalProps {
  readonly item: RecentRequestItem;
  /** Adapter for this item's integration, or null when it has no member list. */
  readonly source: RequestDetailSource | null;
  readonly csrfToken: string | null;
  readonly onClose: () => void;
  /** Called after this request was cancelled so the hosting view can reload. */
  readonly onChanged?: () => void;
  readonly onViewRequest?: () => void;
  /** Called with the source's focus target after the modal closed itself. */
  readonly onOpenFocus: (source: RequestDetailSource) => void;
}

/** Generic detail for a request group or single request; the source adapter supplies members. */
export function RequestDetailModal({
  item,
  source,
  csrfToken,
  onClose,
  onChanged,
  onViewRequest,
  onOpenFocus,
}: RequestDetailModalProps): JSX.Element {
  const toast = useToast();
  const [list, setList] = useState<RequestMemberList | null>(null);
  const [loading, setLoading] = useState<boolean>(source !== null);
  const [error, setError] = useState<string | null>(null);
  const [requestingKey, setRequestingKey] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const listRef = useRef<RequestMemberList | null>(list);
  listRef.current = list;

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
          const message = err instanceof Error ? err.message : 'Unable to load the items in this request.';
          if (listRef.current !== null) {
            toast.error(message);
          } else {
            setError(message);
          }
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [source, item, reloadTick, toast]);

  const requestMember = useCallback(
    (member: RequestMember): void => {
      if (member.request === null || csrfToken === null) {
        return;
      }
      setRequestingKey(member.key);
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
            toast.success('Request submitted.');
          } else {
            toast.info(result.message);
            setReloadTick((tick) => tick + 1);
          }
        })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : 'Request failed.');
        })
        .finally(() => {
          setRequestingKey(null);
        });
    },
    [csrfToken, toast],
  );

  // Some members are gone: refetch them and let the view behind the window reload too.
  const handlePartialCancel = useCallback((): void => {
    setReloadTick((tick) => tick + 1);
    onChanged?.();
  }, [onChanged]);

  const hasFocus = source !== null && source.focusFor !== undefined && source.focusFor(item) !== null;

  return (
    <RequestDetailView
      item={item}
      list={list}
      loading={loading}
      error={error}
      feedback={null}
      requestingKey={requestingKey}
      canRequest={csrfToken !== null}
      csrfToken={csrfToken}
      focusLabel={hasFocus ? (source.focusLabel ?? 'Open') : null}
      onClose={onClose}
      {...(onChanged ? { onChanged } : {})}
      onPartialCancel={handlePartialCancel}
      {...(onViewRequest ? { onViewRequest } : {})}
      onOpenFocus={hasFocus ? () => onOpenFocus(source) : null}
      onRequestMember={requestMember}
    />
  );
}
