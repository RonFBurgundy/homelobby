import {
  MAX_TITLE_LINK_TARGETS,
  type ResolvedTitleLink,
  type TitleLinkTarget,
} from '@homelobby/shared';
import type { TitleLinkLookup } from './types';

export type TitleLinkFetcher = (
  targets: readonly TitleLinkTarget[],
) => Promise<readonly ResolvedTitleLink[]>;

export type FrameScheduler = (run: () => void) => () => void;

export interface TitleLinkResolverOptions {
  readonly fetcher: TitleLinkFetcher;
  /** Called after each batch settles so subscribers re-render with the new cache. */
  readonly onChange: () => void;
  /** Defers a flush to the next animation frame; injectable for tests. */
  readonly schedule?: FrameScheduler;
  readonly onError?: (err: unknown) => void;
}

export interface TitleLinkResolver extends TitleLinkLookup {
  /** Cancels any scheduled flush and ignores in-flight results. */
  dispose(): void;
}

export function titleLinkKey(target: Pick<TitleLinkTarget, 'integration' | 'kind' | 'id'>): string {
  return `${target.integration}\u0000${target.kind}\u0000${target.id}`;
}

/** Validates a candidate against the endpoint's field limits; null when it could never resolve. */
export function toTitleLinkTarget(candidate: TitleLinkTarget): TitleLinkTarget | null {
  const integration = candidate.integration.trim();
  const kind = candidate.kind.trim();
  const id = candidate.id.trim();
  if (integration === '' || kind === '' || id === '') {
    return null;
  }
  if (integration.length > 40 || kind.length > 40 || id.length > 200) {
    return null;
  }
  return { integration, kind, id };
}

function defaultSchedule(run: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const handle = window.requestAnimationFrame(run);
    return () => window.cancelAnimationFrame(handle);
  }
  const handle = setTimeout(run, 0);
  return () => clearTimeout(handle);
}

/**
 * Session-long, batching memo of resolved launch links. `get` returns the cached link (or null while
 * unresolved or when the server has no link) and queues unseen targets; everything queued within one
 * animation frame goes out as chunks of at most `MAX_TITLE_LINK_TARGETS`. Each target is asked once.
 */
export function createTitleLinkResolver(options: TitleLinkResolverOptions): TitleLinkResolver {
  const schedule = options.schedule ?? defaultSchedule;
  const cache = new Map<string, ResolvedTitleLink | null>();
  const seen = new Set<string>();
  let queue: TitleLinkTarget[] = [];
  let cancelScheduled: (() => void) | null = null;
  let disposed = false;

  const flush = (): void => {
    cancelScheduled = null;
    if (disposed || queue.length === 0) return;
    const batch = queue;
    queue = [];
    for (let start = 0; start < batch.length; start += MAX_TITLE_LINK_TARGETS) {
      const chunk = batch.slice(start, start + MAX_TITLE_LINK_TARGETS);
      void options
        .fetcher(chunk)
        .then((links) => {
          if (disposed) return;
          const byKey = new Map(links.map((link) => [titleLinkKey(link), link]));
          for (const target of chunk) {
            const key = titleLinkKey(target);
            cache.set(key, byKey.get(key) ?? null);
          }
          options.onChange();
        })
        .catch((err: unknown) => {
          if (disposed) return;
          // Remembered as "no link" so a failing endpoint is not hammered on every render.
          for (const target of chunk) {
            cache.set(titleLinkKey(target), null);
          }
          options.onError?.(err);
        });
    }
  };

  return {
    get(target: TitleLinkTarget): ResolvedTitleLink | null {
      const link = toTitleLinkTarget(target);
      if (link === null || disposed) return null;
      const key = titleLinkKey(link);
      if (cache.has(key)) {
        return cache.get(key) ?? null;
      }
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(link);
        if (cancelScheduled === null) {
          cancelScheduled = schedule(flush);
        }
      }
      return null;
    },
    dispose(): void {
      disposed = true;
      cancelScheduled?.();
      cancelScheduled = null;
      queue = [];
    },
  };
}
