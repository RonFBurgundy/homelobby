/**
 * Side-effect polyfills for running Vitest on the pinned Node 20 host.
 *
 * Vitest's reporters call `Map.groupBy` (Node 21+) in the main process, so a
 * failing test would otherwise crash the reporter and hide the assertion
 * message. Imported by `vitest.config.ts`; installs only when missing.
 */
type GroupBy = <K, T>(items: Iterable<T>, keySelector: (item: T, index: number) => K) => Map<K, T[]>;

const mapWithGroupBy = Map as MapConstructor & { groupBy?: GroupBy };

if (typeof mapWithGroupBy.groupBy !== 'function') {
  const groupBy: GroupBy = <K, T>(
    items: Iterable<T>,
    keySelector: (item: T, index: number) => K,
  ): Map<K, T[]> => {
    if (typeof keySelector !== 'function') {
      throw new TypeError('Map.groupBy: keySelector is not a function');
    }
    const groups = new Map<K, T[]>();
    let index = 0;
    for (const item of items) {
      const key = keySelector(item, index);
      index += 1;
      const group = groups.get(key);
      if (group === undefined) {
        groups.set(key, [item]);
      } else {
        group.push(item);
      }
    }
    return groups;
  };

  Object.defineProperty(Map, 'groupBy', {
    value: groupBy,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

export {};
