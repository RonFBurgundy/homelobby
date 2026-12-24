import type { TasteMap, TasteMapWindow } from '@homelobby/shared';

export const BUILD_POLL_MS = 10_000;
export const MAX_BUILD_POLLS = 60;

export class TasteMapBuildTimeoutError extends Error {
  constructor() {
    super('Your map is taking too long to draw');
    this.name = 'TasteMapBuildTimeoutError';
  }
}

export interface LoadTasteMapOptions {
  readonly fetchMap: (window: TasteMapWindow) => Promise<TasteMap>;
  readonly window: TasteMapWindow;
  readonly isCancelled: () => boolean;
  /** Called with each `building` placeholder so the UI can show progress while polling. */
  readonly onBuilding?: (map: TasteMap) => void;
  readonly intervalMs?: number;
  readonly maxPolls?: number;
}

/**
 * Fetches a window's map and, while the source reports `building`, asks again every
 * `intervalMs` until it is ready. Resolves null when cancelled, rejects on fetch error
 * or after `maxPolls` building answers.
 */
export async function loadTasteMapUntilReady(opts: LoadTasteMapOptions): Promise<TasteMap | null> {
  const interval = opts.intervalMs ?? BUILD_POLL_MS;
  const maxPolls = opts.maxPolls ?? MAX_BUILD_POLLS;
  for (let polls = 0; ; ) {
    const map = await opts.fetchMap(opts.window);
    if (opts.isCancelled()) return null;
    if (map.status === 'ready') return map;
    polls += 1;
    if (polls >= maxPolls) throw new TasteMapBuildTimeoutError();
    opts.onBuilding?.(map);
    await new Promise<void>((resolve) => globalThis.setTimeout(resolve, interval));
    if (opts.isCancelled()) return null;
  }
}
