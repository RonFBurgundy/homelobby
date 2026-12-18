import type {
  AvailabilityWatcher,
  NotificationLogger,
  NotifyFn,
  WatcherRegistry,
} from './types.js';

const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** First run of every watcher waits this long after start, so boot stays quiet. */
const FIRST_RUN_DELAY_MS = 60_000;

export function createWatcherRegistry(): WatcherRegistry {
  const watchers = new Map<string, AvailabilityWatcher>();
  return {
    register(watcher): void {
      if (!/^[a-z][a-z0-9_-]*$/.test(watcher.id)) {
        throw new Error(`Invalid watcher id: "${watcher.id}"`);
      }
      if (!Number.isFinite(watcher.intervalMs) || watcher.intervalMs <= 0) {
        throw new Error(`Watcher "${watcher.id}" needs a positive intervalMs`);
      }
      if (watchers.has(watcher.id)) {
        throw new Error(`Watcher already registered: ${watcher.id}`);
      }
      watchers.set(watcher.id, watcher);
    },
    list(): readonly AvailabilityWatcher[] {
      return [...watchers.values()];
    },
  };
}

export interface WatcherScheduler {
  start(): void;
  /** Stops all timers and resolves once in-flight runs have settled. */
  stop(): Promise<void>;
  /** Runs one watcher now (skipped when its previous run is still going). */
  runNow(id: string): Promise<boolean>;
}

export interface CreateWatcherSchedulerOptions {
  readonly watchers: readonly AvailabilityWatcher[];
  readonly notify: NotifyFn;
  readonly logger: NotificationLogger;
  /** Called once a day (and once at start); failures are logged. */
  readonly prune?: () => void;
  readonly pruneIntervalMs?: number;
}

export function createWatcherScheduler(options: CreateWatcherSchedulerOptions): WatcherScheduler {
  const { watchers, notify, logger } = options;
  const running = new Map<string, Promise<void>>();
  const timers: NodeJS.Timeout[] = [];
  let started = false;

  const runPrune = (): void => {
    if (!options.prune) return;
    try {
      options.prune();
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : 'unknown error' },
        'Notification prune failed',
      );
    }
  };

  async function runNow(id: string): Promise<boolean> {
    const watcher = watchers.find((w) => w.id === id);
    if (!watcher) {
      throw new Error(`Unknown watcher: ${id}`);
    }
    if (running.has(id)) {
      return false;
    }
    const run = (async (): Promise<void> => {
      try {
        await watcher.run({ notify, logger });
      } catch (err) {
        logger.warn(
          { watcher: id, err: err instanceof Error ? err.message : 'unknown error' },
          'Availability watcher run failed',
        );
      }
    })().finally(() => {
      running.delete(id);
    });
    running.set(id, run);
    await run;
    return true;
  }

  return {
    start(): void {
      if (started) return;
      started = true;
      runPrune();
      for (const watcher of watchers) {
        const firstRun = setTimeout(() => {
          void runNow(watcher.id);
          const timer = setInterval(() => {
            void runNow(watcher.id);
          }, watcher.intervalMs);
          timer.unref();
          timers.push(timer);
        }, FIRST_RUN_DELAY_MS);
        firstRun.unref();
        timers.push(firstRun);
      }
      const pruneTimer = setInterval(runPrune, options.pruneIntervalMs ?? PRUNE_INTERVAL_MS);
      pruneTimer.unref();
      timers.push(pruneTimer);
    },
    async stop(): Promise<void> {
      for (const timer of timers) {
        clearTimeout(timer);
        clearInterval(timer);
      }
      timers.length = 0;
      started = false;
      await Promise.allSettled([...running.values()]);
    },
    runNow,
  };
}
