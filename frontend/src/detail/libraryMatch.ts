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

const targets = new Map<string, string>();
let pendingRequest: LibraryOpenRequest | null = null;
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
  pendingRequest = req;
  notifyLibraryOpen();
  navigate({ tab: pageId, filter: 'all' });
  return true;
}

export function takeLibraryOpen(format: string): LibraryOpenRequest | null {
  if (pendingRequest === null || pendingRequest.match.format !== format) {
    return null;
  }
  const taken = pendingRequest;
  pendingRequest = null;
  return taken;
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
        try {
          const results = await currentOpts.search(req);
          if (!isStillActive()) {
            return;
          }
          const latestOpts = optsRef.current;
          const found = results.find((item) => latestOpts.idOf(item) === externalId);
          if (found !== undefined) {
            latestOpts.open(found);
          } else {
            console.warn('[library-match] matched item not found', {
              format: req.match.format,
              externalId,
            });
          }
        } catch (err: unknown) {
          if (!isStillActive()) {
            return;
          }
          console.warn('[library-match] matched item not found', {
            format: req.match.format,
            externalId,
            error: err instanceof Error ? err.message : String(err),
          });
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
