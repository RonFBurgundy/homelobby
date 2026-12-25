import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Film,
  Globe,
  Music,
  Radio,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Tv,
} from 'lucide-react';
import type { ConnectionDetail, ConnectionItem, ConnectionState, ServiceIcon } from '@homelobby/shared';
import { copyText, type CopyOutcome } from '../services/clipboard';
import { fetchConnections } from '../services/connectionsApi';
import { keepInView } from '../lib/scrollAnchor';
import { AudiobookIcon } from '../components/media';
import { ListRow, StatusChip, useToast, type StatusTone } from '../components/ui';
import { ConnectionSetupPanel } from './ConnectionSetupPanel';

const ICONS: Record<ServiceIcon, typeof Tv> = {
  tv: Tv,
  music: Music,
  film: Film,
  book: BookOpen,
  headphones: AudiobookIcon,
  search: Search,
  server: Server,
  globe: Globe,
  radio: Radio,
  sparkles: Sparkles,
};

const STATE_CHIP: Record<ConnectionState, { readonly label: string; readonly tone: StatusTone }> = {
  reachable: { label: 'Reachable', tone: 'success' },
  unreachable: { label: 'Not responding', tone: 'error' },
  configured: { label: 'Set up', tone: 'neutral' },
  incomplete: { label: 'Missing settings', tone: 'attention' },
  not_configured: { label: 'Not set up', tone: 'off' },
};

const DETAIL_TONE: Record<ConnectionDetail['tone'], StatusTone> = {
  good: 'success',
  warn: 'attention',
  neutral: 'neutral',
};

function CopyNamesButton({ names }: { readonly names: readonly string[] }): JSX.Element {
  const toast = useToast();
  const [status, setStatus] = useState<'idle' | CopyOutcome>('idle');
  const copy = (): void => {
    void copyText(names.join('\n')).then((outcome) => {
      setStatus(outcome);
      if (outcome === 'unavailable') {
        toast.error('Copy is not available here. Select the names instead.');
      } else if (outcome === 'failed') {
        toast.error('Copy failed. Select the names instead.');
      }
    });
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="tape-deck-btn inline-flex h-7 items-center gap-1.5 px-2 text-micro text-ink-secondary"
    >
      {status === 'copied' ? (
        <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3" aria-hidden="true" />
      )}
      {status === 'copied' ? 'Copied' : 'Copy names'}
    </button>
  );
}

function NameList({ label, names }: { readonly label: string; readonly names: readonly string[] }): JSX.Element {
  return (
    <div>
      <p className="text-micro uppercase tracking-wider text-ink-muted">{label}</p>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {names.map((name) => (
          <li
            key={name}
            className="min-w-0 break-all rounded-ctl border border-line bg-elevated px-1.5 py-0.5 font-mono text-micro text-ink"
          >
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConnectionRow({
  item,
  csrfToken,
}: {
  readonly item: ConnectionItem;
  readonly csrfToken: string | null;
}): JSX.Element {
  const [setupOpen, setSetupOpen] = useState<boolean>(false);
  const rowRef = useRef<HTMLLIElement | null>(null);
  const Icon = ICONS[item.icon];
  const chip = STATE_CHIP[item.state];
  const showMissing = item.state === 'incomplete' || item.state === 'not_configured';
  const missingRequired = showMissing ? item.env.filter((v) => v.required && !v.set).map((v) => v.name) : [];
  const unsetOptional = showMissing ? item.env.filter((v) => !v.required && !v.set).map((v) => v.name) : [];
  const details = item.details ?? [];
  const advisories = item.advisories ?? [];
  const hasNames = missingRequired.length > 0 || unsetOptional.length > 0;
  return (
    <li ref={rowRef}>
      <ListRow
        as="div"
        media={<Icon className="mt-0.5 h-5 w-5 text-amber" aria-hidden="true" />}
        title={item.name}
        meta={item.description}
        status={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {item.env.length > 0 ? (
              <button
                type="button"
                onClick={() => keepInView(rowRef.current, () => setSetupOpen((open) => !open))}
                aria-expanded={setupOpen}
                aria-label={`${setupOpen ? 'Close' : 'Open'} ${item.testable ? 'check values' : 'set up'} for ${item.name}`}
                className="tape-deck-btn inline-flex h-7 items-center px-2 text-micro text-ink-secondary"
              >
                {item.testable ? 'Check values' : 'Set up'}
              </button>
            ) : null}
            <StatusChip tone={chip.tone} label={chip.label} />
          </div>
        }
      >
        {details.length > 0 ? (
          <ul className="mt-1 space-y-1 border-t border-line-subtle pt-2" aria-label={`${item.name} health`}>
            {details.map((detail) => (
              <li key={detail.label} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-ink-secondary">{detail.label}</span>
                <StatusChip tone={DETAIL_TONE[detail.tone]} label={detail.value} />
              </li>
            ))}
          </ul>
        ) : null}
        {advisories.length > 0 ? (
          <ul className="mt-1 space-y-1.5 border-t border-line-subtle pt-2" aria-label={`${item.name} advisories`}>
            {advisories.map((advisory) => (
              <li
                key={advisory}
                role="status"
                className="rounded-ctl border border-amber/40 bg-amber/10 px-2.5 py-1.5 text-xs text-amber"
              >
                {advisory}
              </li>
            ))}
          </ul>
        ) : null}
        {hasNames ? (
          <div className="mt-1 space-y-2 border-t border-line-subtle pt-2">
            {missingRequired.length > 0 ? <NameList label="Still needed" names={missingRequired} /> : null}
            {unsetOptional.length > 0 ? <NameList label="Optional" names={unsetOptional} /> : null}
            <CopyNamesButton names={[...missingRequired, ...unsetOptional]} />
          </div>
        ) : null}
        {setupOpen ? <ConnectionSetupPanel item={item} csrfToken={csrfToken} /> : null}
      </ListRow>
    </li>
  );
}

export interface ConnectionsListProps {
  readonly connections: readonly ConnectionItem[];
  readonly csrfToken?: string | null;
}

/** Pure presentation of connection status; no fetching. */
export function ConnectionsList({ connections, csrfToken = null }: ConnectionsListProps): JSX.Element {
  if (connections.length === 0) {
    return (
      <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
        This server does not report any connections.
      </p>
    );
  }
  const setUp = connections.filter((c) => c.state !== 'not_configured');
  const notSetUp = connections.filter((c) => c.state === 'not_configured');
  return (
    <div className="space-y-5">
      {setUp.length > 0 ? (
        <ul className="space-y-2" aria-label="Set up services">
          {setUp.map((item) => (
            <ConnectionRow key={item.slug} item={item} csrfToken={csrfToken} />
          ))}
        </ul>
      ) : null}
      {notSetUp.length > 0 ? (
        <section aria-labelledby="connections-not-set-up" className="space-y-2">
          <h3
            id="connections-not-set-up"
            className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted"
          >
            Not set up
          </h3>
          <ul className="space-y-2">
            {notSetUp.map((item) => (
              <ConnectionRow key={item.slug} item={item} csrfToken={csrfToken} />
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-xs text-ink-muted">Reachable means the service answered. It does not check the key.</p>
    </div>
  );
}

export interface ConnectionsSectionProps {
  readonly csrfToken: string | null;
}

/** Admin view of which integrations are set up, with a per-row helper to check values and write env lines. */
export function ConnectionsSection({ csrfToken }: ConnectionsSectionProps): JSX.Element {
  const toast = useToast();
  const [connections, setConnections] = useState<readonly ConnectionItem[] | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const hasLoadedRef = useRef<boolean>(false);

  const load = useCallback((): void => {
    setLoading(true);
    setLoadError(null);
    fetchConnections()
      .then((next) => {
        hasLoadedRef.current = true;
        setConnections(next);
      })
      .catch((err: unknown) => {
        console.error('Unable to load connections', err);
        const msg = err instanceof Error ? err.message : 'Unable to load connections.';
        if (hasLoadedRef.current) {
          toast.error(msg);
        } else {
          setLoadError(msg);
        }
      })
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <p className="min-w-0 text-xs text-ink-secondary">
          Services are set up with environment variables on your server, so their addresses and keys never pass
          through the browser. Change them there, then restart Home Lobby.
        </p>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 self-start px-3 text-micro text-ink-secondary disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>
      {connections === null ? (
        loadError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
          >
            <span className="min-w-0 break-words">{loadError}</span>
            <button type="button" onClick={load} className="tape-deck-btn h-7 px-2 text-micro text-ink-secondary">
              Retry
            </button>
          </div>
        ) : loading ? (
          <div aria-label="Loading connections" className="animate-pulse space-y-2">
            <div className="h-16 w-full rounded-card border border-line-subtle bg-card" />
            <div className="h-16 w-full rounded-card border border-line-subtle bg-card" />
            <div className="h-16 w-full rounded-card border border-line-subtle bg-card" />
          </div>
        ) : null
      ) : (
        <ConnectionsList connections={connections} csrfToken={csrfToken} />
      )}
    </div>
  );
}
