import { useEffect, useRef } from 'react';
import type { LibraryFormatMatch } from '@homelobby/shared';
import { navigate } from '../navigation/history';

export interface LibraryOpenRequest {
  readonly match: LibraryFormatMatch;
  readonly title: string;
  readonly authors: readonly string[];
}

export interface UsePendingLibraryOpenOptions<T> {
  readonly loadedItems: readonly T[];
  readonly idOf: (item: T) => string;
  readonly search: (req: LibraryOpenRequest) => Promise<readonly T[]>;
  readonly open: (item: T) => void;
}

/** A request nobody consumed within this window is stale (the user went elsewhere). */
const PENDING_TTL_MS = 60_000;

const targets = new Map<string, string>();
let pendingRequest: { readonly req: LibraryOpenRequest; readonly queuedAt: number } | null = null;
const listeners = new Set<() => void>();

export function registerLibraryMatchTarget(format: string, pageId: string): () => void {
  targets.set(format, pageId);
  return () => {
    if (targets.get(format) === pageId) {
      targets.delete(format);
    }
  };
}

export function libraryMatchPageFor(format: string): string | undefined {
  return targets.get(format);
}

registerLibraryMatchTarget('ebook', 'books');
registerLibraryMatchTarget('audiobook', 'audiobooks');

export function subscribeLibraryOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyLibraryOpen(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

export function requestLibraryOpen(req: LibraryOpenRequest): boolean {
  const pageId = libraryMatchPageFor(req.match.format);
  if (pageId === undefined) {
    return false;
  }
  pendingRequest = { req, queuedAt: Date.now() };
  notifyLibraryOpen();
  navigate({ tab: pageId, filter: 'all' });
  return true;
}

export function takeLibraryOpen(format: string): LibraryOpenRequest | null {
  if (pendingRequest === null || pendingRequest.req.match.format !== format) {
    return null;
  }
  const taken = pendingRequest;
  pendingRequest = null;
  return Date.now() - taken.queuedAt > PENDING_TTL_MS ? null : taken.req;
}

/**
 * Puts a taken request back when its consumer went away before finishing, so a remounted
 * consumer completes it. A newer request wins; live consumers are notified.
 */
function requeueLibraryOpen(req: LibraryOpenRequest): void {
  if (pendingRequest !== null) {
    return;
  }
  pendingRequest = { req, queuedAt: Date.now() };
  notifyLibraryOpen();
}

/**
 * Title forms to search the target library with, most specific first: the matched item's own
 * title (falling back to the source title for rows indexed before titles were stored), then the
 * same title without subtitle or bracketed text, mirroring how the index normalises titles.
 */
export function libraryOpenSearchTitles(req: LibraryOpenRequest): string[] {
  const first = (req.match.title ?? req.title).trim();
  const simplified = (first.split(/[:(\[]/)[0] ?? first).trim();
  const titles = [first];
  if (simplified.length > 0 && simplified !== first) {
    titles.push(simplified);
  }
  return titles.filter((t) => t.length > 0);
}

export function usePendingLibraryOpen<T>(
  format: string,
  opts: UsePendingLibraryOpenOptions<T>,
): void {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const mountedRef = useRef(false);
  const formatRef = useRef(format);
  formatRef.current = format;

  useEffect(() => {
    mountedRef.current = true;
    const isStillActive = (): boolean =>
      mountedRef.current && formatRef.current === format;

    const consume = (): void => {
      const req = takeLibraryOpen(format);
      if (req === null) {
        return;
      }
      const currentOpts = optsRef.current;
      const externalId = req.match.externalId;
      const loaded = currentOpts.loadedItems.find(
        (item) => currentOpts.idOf(item) === externalId,
      );
      if (loaded !== undefined) {
        if (isStillActive()) {
          currentOpts.open(loaded);
        }
        return;
      }
      void (async () => {
        const notFound = (error?: string): void => {
          console.warn('[library-match] matched item not found', {
            format: req.match.format,
            externalId,
            ...(error === undefined ? {} : { error }),
          });
        };
        try {
          for (const title of libraryOpenSearchTitles(req)) {
            const results = await currentOpts.search({ ...req, title: title });
            if (!isStillActive()) {
              requeueLibraryOpen(req);
              return;
            }
            const latestOpts = optsRef.current;
            const found = results.find((item) => latestOpts.idOf(item) === externalId);
            if (found !== undefined) {
              latestOpts.open(found);
              return;
            }
          }
          notFound();
        } catch (err: unknown) {
          if (!isStillActive()) {
            requeueLibraryOpen(req);
            return;
          }
          notFound(err instanceof Error ? err.message : String(err));
        }
      })();
    };

    consume();
    const unsubscribe = subscribeLibraryOpen(consume);
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, [format]);
}
