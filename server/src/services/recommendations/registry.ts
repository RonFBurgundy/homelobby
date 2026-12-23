import type {
  CandidateSource,
  CandidateSourceRegistry,
  TasteSource,
  TasteSourceRegistry,
} from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9_-]{0,39}$/;

function createSourceRegistry<T extends { readonly id: string }>(
  kind: string,
  initial: readonly T[],
): { register(source: T): void; list(): readonly T[] } {
  const sources = new Map<string, T>();
  const registry = {
    register(source: T): void {
      if (!SOURCE_ID.test(source.id)) {
        throw new Error(`Invalid ${kind} id: "${source.id}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`${kind} already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: (): readonly T[] => [...sources.values()],
  };
  for (const source of initial) registry.register(source);
  return registry;
}

export function createTasteSourceRegistry(initial: readonly TasteSource[] = []): TasteSourceRegistry {
  return createSourceRegistry('Recommendation taste source', initial);
}

export function createCandidateSourceRegistry(
  initial: readonly CandidateSource[] = [],
): CandidateSourceRegistry {
  return createSourceRegistry('Recommendation candidate source', initial);
}
