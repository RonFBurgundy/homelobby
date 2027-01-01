import { useEffect, useState, type ReactNode } from 'react';
import type { LibraryFormatMatch, LibraryItemResponse } from '@homelobby/shared';
import { fetchLibraryItem } from '../../../services';
import './builtins';
import {
  getLibraryFormatSection,
  warnMissingLibraryFormatSection,
  type LibraryFormatContext,
} from './registry';

export interface LibraryFormatsPanelProps {
  /** The entry whose detail modal is open; always listed first. */
  readonly primary: LibraryItemResponse;
  readonly ctx: LibraryFormatContext;
  /** Shown only while no other format is held (or loading), e.g. a "Request audiobook" button. */
  readonly requestSlot?: ReactNode;
}

export type MatchState =
  | { readonly status: 'loading' }
  | { readonly status: 'done'; readonly entry: LibraryItemResponse | null };

export function matchKey(match: LibraryFormatMatch): string {
  return `${match.sourceId}\u0000${match.externalId}`;
}

function entryKey(entry: LibraryItemResponse): string {
  return `${entry.format}:${entry.sourceId}:${String(entry.item.id)}`;
}

/** The primary's matches other than itself (another format, or another library's copy). */
export function otherFormatMatches(primary: LibraryItemResponse): LibraryFormatMatch[] {
  return (primary.item.libraryMatches ?? []).filter(
    (match) => !isSameLibraryItem(match, primary),
  );
}

export function isSameLibraryItem(
  match: LibraryFormatMatch,
  entry: LibraryItemResponse,
): boolean {
  return (
    match.format === entry.format &&
    match.sourceId === entry.sourceId &&
    match.externalId === String(entry.item.id)
  );
}

/** Loading state for registered formats; formats with no registered section are settled (skipped). */
export function initialMatchStates(
  matches: readonly LibraryFormatMatch[],
): Map<string, MatchState> {
  const initial = new Map<string, MatchState>();
  for (const match of matches) {
    if (getLibraryFormatSection(match.format)) {
      initial.set(matchKey(match), { status: 'loading' });
    } else {
      warnMissingLibraryFormatSection(match.format);
      initial.set(matchKey(match), { status: 'done', entry: null });
    }
  }
  return initial;
}

export interface LoadLibraryMatchesDeps {
  readonly fetchItem: (sourceId: string, externalId: string) => Promise<LibraryItemResponse | null>;
  readonly isCancelled: () => boolean;
  readonly onSettled: (key: string, entry: LibraryItemResponse | null) => void;
}

/**
 * Fetches every registered-format match in parallel. A failed fetch is logged and settles as
 * null so one broken library never hides the others.
 */
export async function loadLibraryMatches(
  matches: readonly LibraryFormatMatch[],
  deps: LoadLibraryMatchesDeps,
): Promise<void> {
  await Promise.all(
    matches
      .filter((match) => getLibraryFormatSection(match.format) !== undefined)
      .map(async (match) => {
        let entry: LibraryItemResponse | null = null;
        try {
          entry = await deps.fetchItem(match.sourceId, match.externalId);
        } catch (err: unknown) {
          console.warn(
            `[LibraryFormatsPanel] Failed to load ${match.format} item ${match.sourceId}/${match.externalId}:`,
            err,
          );
        }
        if (!deps.isCancelled()) {
          deps.onSettled(matchKey(match), entry);
        }
      }),
  );
}

/**
 * One list of every format the library holds for a title, with the same actions wherever the
 * title is opened from. Other formats are fetched from the primary's `libraryMatches`.
 */
export function LibraryFormatsPanel({
  primary,
  ctx,
  requestSlot,
}: LibraryFormatsPanelProps): JSX.Element {
  const matches = otherFormatMatches(primary);
  const matchesSignature = matches.map(matchKey).join('|');
  const primaryKey = entryKey(primary);
  const [fetched, setFetched] = useState<ReadonlyMap<string, MatchState>>(new Map());

  useEffect(() => {
    let cancelled = false;
    setFetched(initialMatchStates(matches));
    void loadLibraryMatches(matches, {
      fetchItem: fetchLibraryItem,
      isCancelled: () => cancelled,
      onSettled: (key, entry) => {
        setFetched((prev) => new Map(prev).set(key, { status: 'done', entry }));
      },
    });
    return () => {
      cancelled = true;
    };
    // matchesSignature captures the matches' identity; primaryKey resets state per opened item.
  }, [matchesSignature, primaryKey]);

  return <LibraryFormatsView primary={primary} ctx={ctx} requestSlot={requestSlot} fetched={fetched} />;
}

export interface LibraryFormatsViewProps extends LibraryFormatsPanelProps {
  readonly fetched: ReadonlyMap<string, MatchState>;
}

/** Pure rendering of the panel for a given fetch state (the hook above supplies it). */
export function LibraryFormatsView({
  primary,
  ctx,
  requestSlot,
  fetched,
}: LibraryFormatsViewProps): JSX.Element {
  const matches = otherFormatMatches(primary);
  const primaryKey = entryKey(primary);
  const primarySection = getLibraryFormatSection(primary.format);
  if (!primarySection) {
    warnMissingLibraryFormatSection(primary.format);
  }
  const otherCtx: LibraryFormatContext = { ...ctx, save: undefined };

  let otherFormatPresent = false;
  const rows: ReactNode[] = [];
  for (const match of matches) {
    const section = getLibraryFormatSection(match.format);
    if (!section) {
      continue;
    }
    const state = fetched.get(matchKey(match)) ?? { status: 'loading' as const };
    if (state.status === 'loading') {
      otherFormatPresent = true;
      rows.push(
        <div
          key={matchKey(match)}
          role="status"
          aria-label={`Loading ${section.label}`}
          className="flex h-[54px] animate-pulse items-center gap-2 rounded-ctl border border-line bg-card px-3"
        >
          <section.icon className="h-4 w-4 shrink-0 text-ink-muted" />
          <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            {section.label}
          </span>
        </div>,
      );
      continue;
    }
    if (state.entry === null) {
      continue;
    }
    const rendered = section.render(state.entry, otherCtx);
    if (rendered !== null && rendered !== undefined) {
      otherFormatPresent = true;
      rows.push(<div key={matchKey(match)}>{rendered}</div>);
    }
  }

  return (
    <section aria-label="Formats" className="mt-5 space-y-2 border-t border-line-subtle pt-4">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        Formats
      </h4>
      {primarySection ? <div key={primaryKey}>{primarySection.render(primary, ctx)}</div> : null}
      {rows}
      {!otherFormatPresent && requestSlot ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">{requestSlot}</div>
      ) : null}
    </section>
  );
}
