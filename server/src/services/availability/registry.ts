import type {
  AvailabilityChecker,
  AvailabilityCheckerRegistry,
  AvailabilityListener,
  AvailabilityListenerRegistry,
} from './types.js';

const CHECKER_ID = /^[a-z][a-z0-9-]*$/;

export function createAvailabilityCheckerRegistry(
  initial: readonly AvailabilityChecker[] = [],
): AvailabilityCheckerRegistry {
  const checkers = new Map<string, AvailabilityChecker>();
  const registry: AvailabilityCheckerRegistry = {
    register(checker) {
      if (!CHECKER_ID.test(checker.id)) {
        throw new Error(`Invalid availability checker id: ${checker.id}`);
      }
      if (checkers.has(checker.id)) {
        throw new Error(`Duplicate availability checker: ${checker.id}`);
      }
      checkers.set(checker.id, checker);
    },
    list: () => [...checkers.values()],
    forKind: (kind) =>
      [...checkers.values()].filter((c) => c.kinds.includes(kind) && c.isConfigured()),
  };
  for (const checker of initial) registry.register(checker);
  return registry;
}

const LISTENER_ID = /^[a-z][a-z0-9-]*$/;

export function createAvailabilityListenerRegistry(
  initial: readonly AvailabilityListener[] = [],
): AvailabilityListenerRegistry {
  const listeners = new Map<string, AvailabilityListener>();
  const registry: AvailabilityListenerRegistry = {
    register(listener) {
      if (!LISTENER_ID.test(listener.id)) {
        throw new Error(`Invalid availability listener id: ${listener.id}`);
      }
      if (listeners.has(listener.id)) {
        throw new Error(`Duplicate availability listener: ${listener.id}`);
      }
      listeners.set(listener.id, listener);
    },
    list: () => [...listeners.values()],
    async notify(record) {
      for (const listener of listeners.values()) {
        await listener.onAvailable(record);
      }
    },
  };
  for (const listener of initial) registry.register(listener);
  return registry;
}
