import type {
  TitleActionAdapter,
  TitleActionContext,
  TitleActionId,
  TitleActionItem,
  TitleActionRegistry,
  TitleActionSurface,
  TitleActionTarget,
} from './types';

export interface TitleActionAdapterModule {
  readonly adapter?: TitleActionAdapter;
}

const ADAPTER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

const BUILTIN_ADAPTER_MODULES = import.meta.glob<TitleActionAdapterModule>(
  './adapters/*.adapter.ts',
  { eager: true },
);

function isTitleActionAdapter(value: unknown): value is TitleActionAdapter {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<TitleActionAdapter>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.matches === 'function' &&
    typeof candidate.resolve === 'function'
  );
}

function isAdapterFeatureMet(
  adapter: TitleActionAdapter,
  featureAvailable: (id: string) => boolean,
): boolean {
  const required = adapter.requiresAnyFeature;
  if (required === undefined) {
    return true;
  }
  return required.some((id) => featureAvailable(id));
}

function isDevEnvironment(): boolean {
  try {
    return Boolean(import.meta.env?.DEV);
  } catch {
    return false;
  }
}

function compareActions(a: TitleActionItem, b: TitleActionItem): number {
  if (a.priority !== b.priority) {
    return a.priority - b.priority;
  }
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Registry of per-title action adapters.
 * Adapters run in registration order; hidden and off-surface items are dropped,
 * duplicates by `id` keep the first adapter's item, and results are sorted by
 * `priority` ascending then `id` ascending.
 */
export function createTitleActionRegistry(): TitleActionRegistry {
  const adapters: TitleActionAdapter[] = [];

  return {
    register(adapter: TitleActionAdapter): () => void {
      if (!ADAPTER_ID_PATTERN.test(adapter.id)) {
        throw new Error(`Invalid title action adapter id: ${adapter.id}`);
      }
      adapters.push(adapter);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        const idx = adapters.indexOf(adapter);
        if (idx !== -1) {
          adapters.splice(idx, 1);
        }
      };
    },

    resolve(
      target: TitleActionTarget,
      surface: TitleActionSurface,
      ctx: TitleActionContext,
    ): readonly TitleActionItem[] {
      const seen = new Map<TitleActionId, string>();
      const collected: TitleActionItem[] = [];

      for (const adapter of adapters) {
        if (!isAdapterFeatureMet(adapter, ctx.featureAvailable)) {
          continue;
        }
        if (!adapter.matches(target)) {
          continue;
        }
        const items = adapter.resolve(target, ctx);
        for (const item of items) {
          if (item.availability.state === 'hidden') {
            continue;
          }
          if (!item.surfaces.includes(surface)) {
            continue;
          }
          const existingAdapterId = seen.get(item.id);
          if (existingAdapterId !== undefined) {
            if (isDevEnvironment()) {
              console.warn(
                `[TitleActionRegistry] Duplicate action "${item.id}" on surface "${surface}" from adapter "${adapter.id}" (already provided by "${existingAdapterId}"); keeping first.`,
              );
            }
            continue;
          }
          seen.set(item.id, adapter.id);
          collected.push(item);
        }
      }

      collected.sort(compareActions);
      return collected;
    },
  };
}

/**
 * Registers every `adapter` exported by a glob module map (sorted deterministically by path)
 * into a fresh registry. Defaults to all `./adapters/*.adapter.ts` modules discovered via Vite glob.
 */
export function createDefaultTitleActionRegistry(
  modules: Readonly<Record<string, TitleActionAdapterModule>> = BUILTIN_ADAPTER_MODULES,
): TitleActionRegistry {
  const registry = createTitleActionRegistry();
  const paths = Object.keys(modules).sort();
  for (const path of paths) {
    const mod = modules[path];
    if (mod && isTitleActionAdapter(mod.adapter)) {
      registry.register(mod.adapter);
    }
  }
  return registry;
}
