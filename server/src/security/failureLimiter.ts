/**
 * Bounded in-memory sliding-window failure counter, keyed by an arbitrary string (for example
 * `<provider>:<lowercased username>`). Used to throttle guessing against one account regardless of
 * how many source addresses the guesses come from.
 */
export interface FailureLimiter {
  /** True when the key has reached its failure budget inside the window. */
  isBlocked(key: string): boolean;
  recordFailure(key: string): void;
  /** Forget the key (call after a successful sign-in). */
  reset(key: string): void;
}

export interface FailureLimiterOptions {
  readonly maxFailures: number;
  readonly windowMs: number;
  /** Upper bound on tracked keys; the least recently failed key is dropped first. */
  readonly maxKeys?: number;
  readonly now?: () => number;
}

export function createFailureLimiter(options: FailureLimiterOptions): FailureLimiter {
  const maxKeys = options.maxKeys ?? 5000;
  const now = options.now ?? Date.now;
  const failures = new Map<string, number[]>();

  const live = (key: string, at: number): number[] => {
    const recent = (failures.get(key) ?? []).filter((t) => at - t < options.windowMs);
    if (recent.length === 0) {
      failures.delete(key);
    } else {
      failures.set(key, recent);
    }
    return recent;
  };

  return {
    isBlocked(key) {
      return live(key, now()).length >= options.maxFailures;
    },
    recordFailure(key) {
      const at = now();
      const recent = live(key, at);
      recent.push(at);
      // Re-insert so Map iteration order tracks recency, then trim the oldest keys.
      failures.delete(key);
      failures.set(key, recent.slice(-options.maxFailures));
      while (failures.size > maxKeys) {
        const oldest = failures.keys().next();
        if (oldest.done) break;
        failures.delete(oldest.value);
      }
    },
    reset(key) {
      failures.delete(key);
    },
  };
}
