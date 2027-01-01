import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Search } from 'lucide-react';
import type { IssueProviderInfo } from '@homelobby/shared';
import { useFeatureChecker } from '../../../features';
import { ListRow, Modal, ToolButton, useToast } from '../../ui';
import type { ReportIssueDescriptor } from './issuesRegistry';
import {
  availableIssueSearchers,
  issueTargetSearchers,
  type IssueTargetHit,
  type IssueTargetSearcher,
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

const ALL_GROUPS = 'all';

interface GroupState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly hits: readonly IssueTargetHit[];
}

const LOADING: GroupState = { status: 'loading', hits: [] };

/** Results belong to the query they were asked for, so stale groups never show under a newer one. */
interface SearchState {
  readonly query: string;
  readonly groups: Readonly<Record<string, GroupState>>;
}

const IDLE: SearchState = { query: '', groups: {} };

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

interface SearchGroup {
  readonly searcher: IssueTargetSearcher;
  readonly state: GroupState;
}

interface GroupPillsProps {
  readonly groups: readonly SearchGroup[];
  readonly selected: string;
  readonly onSelect: (id: string) => void;
}

/** Same chips as the Discover search: "All" plus one per group that found something. */
function GroupPills({ groups, selected, onSelect }: GroupPillsProps): JSX.Element {
  const total = groups.reduce((sum, group) => sum + group.state.hits.length, 0);
  const chips = [
    { id: ALL_GROUPS, label: `All (${total})` },
    ...groups.map(({ searcher, state }) => ({
      id: searcher.id,
      label: `${searcher.label} (${state.hits.length})`,
    })),
  ];
  return (
    <div className="tape-transport-bay flex flex-wrap items-center gap-1">
      {chips.map((chip) => {
        const isSelected = selected === chip.id;
        return (
          <button
            key={chip.id}
            type="button"
            onClick={() => onSelect(chip.id)}
            aria-pressed={isSelected}
            className={`rounded-ctl px-2.5 py-1 font-mono text-micro font-semibold uppercase tracking-wider transition-colors ${
              isSelected
                ? 'bg-card-hover text-amber shadow-[inset_0_1px_0_rgb(var(--c-white)/0.06)]'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * "Report an issue" from the Issues page: one search across every domain the viewer can file a report
 * through, narrowed with category chips. Each domain searches through its registered searcher.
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
  const [query, setQuery] = useState<string>('');
  const [filter, setFilter] = useState<string>(ALL_GROUPS);
  const [state, setState] = useState<SearchState>(IDLE);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const trimmed = query.trim();
  const searchable = trimmed.length >= MIN_QUERY_LENGTH;

  useEffect(() => {
    if (!open) {
      setQuery('');
      setFilter(ALL_GROUPS);
      setState(IDLE);
      setResolvingKey(null);
    }
  }, [open]);

  useEffect(() => {
    setState(IDLE);
    if (!open || trimmed.length < MIN_QUERY_LENGTH) return undefined;
    const controller = new AbortController();
    const settle = (id: string, group: GroupState): void => {
      setState((prev) => ({ query: trimmed, groups: { ...prev.groups, [id]: group } }));
    };
    const timer = window.setTimeout(() => {
      for (const searcher of searchers) {
        searcher
          .search(trimmed, { providers, signal: controller.signal })
          .then((hits) => {
            if (!controller.signal.aborted) settle(searcher.id, { status: 'ready', hits });
          })
          .catch((err: unknown) => {
            if (controller.signal.aborted) return;
            console.warn(`[ReportTargetPicker] ${searcher.id} search failed:`, err);
            settle(searcher.id, { status: 'error', hits: [] });
          });
      }
    }, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, searchers, trimmed, providers]);

  const groups: readonly SearchGroup[] = searchers.map((searcher) => ({
    searcher,
    state: (state.query === trimmed ? state.groups[searcher.id] : undefined) ?? LOADING,
  }));
  const found = groups.filter((group) => group.state.hits.length > 0);
  const total = found.reduce((sum, group) => sum + group.state.hits.length, 0);
  const loading = groups.some((group) => group.state.status === 'loading');
  const failed = groups.filter((group) => group.state.status === 'error');
  const selected = found.some((group) => group.searcher.id === filter) ? filter : ALL_GROUPS;
  const shown = selected === ALL_GROUPS ? found : found.filter((g) => g.searcher.id === selected);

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
          <div className="relative">
            <label htmlFor={inputId} className="sr-only">
              Search titles
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              id={inputId}
              name="report-target-search"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setFilter(ALL_GROUPS);
              }}
              placeholder="Search titles"
              className="h-8 w-full rounded-ctl border border-line bg-obsidian pl-8 pr-8 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
            />
          </div>

          {!searchable ? (
            <p className="text-xs text-ink-secondary">Type a title to find it.</p>
          ) : (
            <>
              <p aria-live="polite" className="font-mono text-xs text-ink-secondary">
                {loading ? (
                  <span className="inline-flex items-center gap-1.5 text-amber">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Searching for &ldquo;{trimmed}&rdquo;
                  </span>
                ) : (
                  `${total} ${total === 1 ? 'match' : 'matches'} for \u201c${trimmed}\u201d`
                )}
              </p>
              {found.length > 0 ? (
                <GroupPills groups={found} selected={selected} onSelect={setFilter} />
              ) : null}
              {selected === ALL_GROUPS
                ? failed.map(({ searcher }) => (
                    <p key={searcher.id} role="alert" className="text-xs text-status-error">
                      {searcher.label} search is unavailable right now.
                    </p>
                  ))
                : null}
              {shown.map(({ searcher, state: group }) => (
                <section key={searcher.id} aria-label={searcher.label} className="space-y-2">
                  <h3 className="text-micro font-semibold uppercase tracking-wider text-ink-secondary">
                    {searcher.label}
                  </h3>
                  <ReportTargetResults
                    hits={group.hits}
                    resolvingKey={resolvingKey}
                    onChoose={(hit) => void choose(hit)}
                  />
                </section>
              ))}
              {!loading && total === 0 && failed.length === 0 ? (
                <p className="text-xs text-ink-secondary">No matches.</p>
              ) : null}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
