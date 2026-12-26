import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Search } from 'lucide-react';
import type { IssueProviderInfo } from '@homelobby/shared';
import { useFeatureChecker } from '../../../features';
import { ListRow, Modal, TabStrip, TextInput, ToolButton, useToast } from '../../ui';
import type { ReportIssueDescriptor } from './issuesRegistry';
import {
  availableIssueSearchers,
  issueTargetSearchers,
  type IssueTargetHit,
  type IssueTargetSearchRegistry,
} from './targetSearch';

const SEARCH_DELAY_MS = 300;
const MIN_QUERY_LENGTH = 2;

export interface ReportTargetPickerProps {
  readonly open: boolean;
  readonly providers: readonly IssueProviderInfo[];
  readonly onClose: () => void;
  /** Called with the descriptor for the chosen title; the caller opens the report form. */
  readonly onPick: (descriptor: ReportIssueDescriptor) => void;
  /** Defaults to the app registry; a test (or a new domain) can pass its own. */
  readonly registry?: IssueTargetSearchRegistry;
}

interface SearchState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly hits: readonly IssueTargetHit[];
}

const IDLE: SearchState = { status: 'idle', hits: [] };

export interface ReportTargetResultsProps {
  readonly hits: readonly IssueTargetHit[];
  readonly resolvingKey: string | null;
  readonly onChoose: (hit: IssueTargetHit) => void;
}

/** One compact row per search hit; titles that cannot be reported yet say why and stay inert. */
export function ReportTargetResults({
  hits,
  resolvingKey,
  onChoose,
}: ReportTargetResultsProps): JSX.Element {
  return (
    <ul className="space-y-2">
      {hits.map((hit) => (
        <ListRow
          key={hit.key}
          title={hit.title}
          subtitle={hit.selectable ? hit.subtitle : (hit.unavailableReason ?? hit.subtitle)}
          media={
            hit.imageUrl ? (
              <img
                src={hit.imageUrl}
                alt=""
                width={32}
                height={48}
                loading="lazy"
                decoding="async"
                className="h-12 w-8 shrink-0 rounded-ctl border border-line object-cover"
              />
            ) : undefined
          }
          tools={
            <ToolButton
              variant="accent"
              icon={<AlertTriangle />}
              label={hit.selectable ? 'Report' : 'Unavailable'}
              ariaLabel={`Report ${hit.title}`}
              busy={resolvingKey === hit.key}
              disabled={!hit.selectable || resolvingKey !== null}
              {...(!hit.selectable && hit.unavailableReason ? { title: hit.unavailableReason } : {})}
              onClick={() => onChoose(hit)}
            />
          }
        />
      ))}
    </ul>
  );
}

/**
 * "Report an issue" from the Issues page: pick the domain, search for the title, choose it. Only domains
 * the viewer can file a report through get a tab; each tab searches through its registered searcher.
 */
export function ReportTargetPicker({
  open,
  providers,
  onClose,
  onPick,
  registry = issueTargetSearchers,
}: ReportTargetPickerProps): JSX.Element {
  const toast = useToast();
  const featureAvailable = useFeatureChecker();
  const searchers = useMemo(
    () => availableIssueSearchers(registry, providers, featureAvailable),
    [registry, providers, featureAvailable],
  );
  const [activeId, setActiveId] = useState<string>('');
  const [query, setQuery] = useState<string>('');
  const [state, setState] = useState<SearchState>(IDLE);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const active = searchers.find((s) => s.id === activeId) ?? searchers[0] ?? null;
  const activeKey = active?.id ?? '';
  const trimmed = query.trim();

  useEffect(() => {
    if (!open) {
      setQuery('');
      setState(IDLE);
      setResolvingKey(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || active === null || trimmed.length < MIN_QUERY_LENGTH) {
      setState(IDLE);
      return undefined;
    }
    const controller = new AbortController();
    setState({ status: 'loading', hits: [] });
    const timer = window.setTimeout(() => {
      active
        .search(trimmed, { providers, signal: controller.signal })
        .then((hits) => {
          if (!controller.signal.aborted) setState({ status: 'ready', hits });
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          console.warn(`[ReportTargetPicker] ${active.id} search failed:`, err);
          setState({ status: 'error', hits: [] });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, active, trimmed, providers]);

  const choose = async (hit: IssueTargetHit): Promise<void> => {
    if (!hit.selectable || resolvingKey !== null) return;
    setResolvingKey(hit.key);
    try {
      const descriptor = await hit.toDescriptor();
      if (descriptor === null) {
        toast.error('This title cannot be reported yet.');
        return;
      }
      onPick(descriptor);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Unable to start the report.');
    } finally {
      setResolvingKey(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Report an issue"
      size="lg"
      initialFocusRef={inputRef}
    >
      {searchers.length === 0 ? (
        <p className="text-xs text-ink-secondary">
          Nothing you have access to can take an issue report right now.
        </p>
      ) : (
        <div className="space-y-3">
          <TabStrip
            items={searchers.map((s) => ({ id: s.id, label: s.label }))}
            activeId={activeKey}
            onSelect={(id) => {
              setActiveId(id);
              setState(IDLE);
            }}
            ariaLabel="Where is the title?"
          />
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <TextInput
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${active?.label ?? 'titles'}`}
              aria-label={`Search ${active?.label ?? 'titles'}`}
              className="pl-8"
            />
          </div>

          <div aria-live="polite" className="space-y-2">
            {trimmed.length < MIN_QUERY_LENGTH ? (
              <p className="text-xs text-ink-secondary">Type a title to find it.</p>
            ) : state.status === 'loading' ? (
              <p className="flex items-center gap-2 text-xs text-ink-secondary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Searching
              </p>
            ) : state.status === 'error' ? (
              <p role="alert" className="text-xs text-status-error">
                Search is unavailable right now.
              </p>
            ) : state.hits.length === 0 ? (
              <p className="text-xs text-ink-secondary">No matches.</p>
            ) : (
              <ReportTargetResults
                hits={state.hits}
                resolvingKey={resolvingKey}
                onChoose={(hit) => void choose(hit)}
              />
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
