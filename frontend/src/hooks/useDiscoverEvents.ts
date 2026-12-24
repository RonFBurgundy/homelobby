import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { DiscoverItemEvent, DiscoverItemEventKind } from '@homelobby/shared';
import { recordDiscoverEvent } from '../services/musicTasteApi';

/** A card counts as seen once at least half of it is on screen. */
export const VISIBLE_RATIO = 0.5;

export interface DiscoverEventReporter {
  /**
   * Tells the server what happened to an artist card in a row. `shown` is sent once per artist per row per
   * session; `opened` also remembers the row so a later successful request can be attributed to it.
   */
  readonly report: (row: string, artist: string, event: DiscoverItemEventKind) => void;
  /** Sends `requested` for an artist that was opened from a Discover row; ignored for any other artist. */
  readonly reportRequested: (artist: string) => void;
}

/** Event bookkeeping without React: dedupe of `shown` and the artist-to-row memory behind `requested`. */
export function createDiscoverEventReporter(
  post: (event: DiscoverItemEvent) => void,
  sourceId: string,
): DiscoverEventReporter {
  const shown = new Set<string>();
  const openedFrom = new Map<string, string>();
  const send = (row: string, artist: string, event: DiscoverItemEventKind): void => {
    post({ source: sourceId, row, artist, event });
  };
  return {
    report(row, artist, event) {
      const name = artist.trim();
      if (!name || !row) return;
      const lower = name.toLowerCase();
      if (event === 'shown') {
        const key = `${row}:${lower}`;
        if (shown.has(key)) return;
        shown.add(key);
      } else if (event === 'opened') {
        openedFrom.set(lower, row);
      }
      send(row, name, event);
    },
    reportRequested(artist) {
      const name = artist.trim();
      if (!name) return;
      const row = openedFrom.get(name.toLowerCase());
      if (row) send(row, name, 'requested');
    },
  };
}

type RequestedListener = (artist: string) => void;
const requestedListeners = new Set<RequestedListener>();

/** A provider that tracks Discover events listens here for requests that went through. Returns an unsubscribe. */
export function registerRequestedListener(listener: RequestedListener): () => void {
  requestedListeners.add(listener);
  return () => {
    requestedListeners.delete(listener);
  };
}

/** Call once a request has succeeded. A failed or cancelled request must never call this. */
export function notifyItemRequested(artist: string): void {
  for (const listener of requestedListeners) listener(artist);
}

/**
 * Runs a request and tells the event listeners about it only once it succeeded. A rejected request
 * propagates and sends nothing, so a failed or cancelled request never counts.
 */
export async function runThenNotifyRequested<T>(run: () => Promise<T>, artist: string): Promise<T> {
  const result = await run();
  notifyItemRequested(artist);
  return result;
}

export interface UseDiscoverEventsReturn extends DiscoverEventReporter {
  /** Stable ref callback for a card's element: reports `shown` once the card is half visible. */
  readonly trackCard: (row: string, artist: string) => (el: HTMLElement | null) => void;
}

/**
 * Reports Discover card events for the taste source `sourceId`. Does nothing while the source is unknown
 * or the session has no CSRF token.
 */
export function useDiscoverEvents(sourceId: string | null, csrfToken: string | null): UseDiscoverEventsReturn {
  const csrfRef = useRef<string | null>(csrfToken);
  csrfRef.current = csrfToken;

  const reporter = useMemo<DiscoverEventReporter | null>(() => {
    if (!sourceId) return null;
    return createDiscoverEventReporter((event) => {
      const csrf = csrfRef.current;
      if (csrf) void recordDiscoverEvent(event, csrf);
    }, sourceId);
  }, [sourceId]);
  const reporterRef = useRef(reporter);
  reporterRef.current = reporter;

  const report = useCallback<DiscoverEventReporter['report']>((row, artist, event) => {
    reporterRef.current?.report(row, artist, event);
  }, []);
  const reportRequested = useCallback((artist: string): void => {
    reporterRef.current?.reportRequested(artist);
  }, []);

  useEffect(() => registerRequestedListener(reportRequested), [reportRequested]);

  const observer = useRef<IntersectionObserver | null>(null);
  const watched = useRef<Map<Element, { row: string; artist: string }>>(new Map());
  const nodeByKey = useRef<Map<string, Element>>(new Map());
  const cardRefs = useRef<Map<string, (el: HTMLElement | null) => void>>(new Map());

  useEffect(() => {
    const seen = watched.current;
    const nodes = nodeByKey.current;
    return () => {
      observer.current?.disconnect();
      observer.current = null;
      seen.clear();
      nodes.clear();
    };
  }, []);

  const trackCard = useCallback(
    (row: string, artist: string): ((el: HTMLElement | null) => void) => {
      const nodeKey = `${row}:${artist.trim().toLowerCase()}`;
      const cached = cardRefs.current.get(nodeKey);
      if (cached) return cached;
      const cb = (el: HTMLElement | null): void => {
        if (!el) {
          const prev = nodeByKey.current.get(nodeKey);
          if (prev) {
            observer.current?.unobserve(prev);
            watched.current.delete(prev);
            nodeByKey.current.delete(nodeKey);
          }
          return;
        }
        if (typeof IntersectionObserver === 'undefined' || !artist.trim()) return;
        if (!observer.current) {
          observer.current = new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const target = watched.current.get(entry.target);
                if (target && entry.isIntersecting && entry.intersectionRatio >= VISIBLE_RATIO) {
                  reporterRef.current?.report(target.row, target.artist, 'shown');
                }
              }
            },
            { threshold: [VISIBLE_RATIO] },
          );
        }
        if (!watched.current.has(el)) observer.current.observe(el);
        watched.current.set(el, { row, artist });
        nodeByKey.current.set(nodeKey, el);
      };
      cardRefs.current.set(nodeKey, cb);
      return cb;
    },
    [],
  );

  return { report, reportRequested, trackCard };
}
