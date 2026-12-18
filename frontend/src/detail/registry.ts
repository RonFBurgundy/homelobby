import type { DetailProvider, DetailRef } from './types';

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export interface DetailRegistry {
  register(provider: DetailProvider): void;
  /** First registered provider whose `canOpen` accepts the ref. */
  resolve(ref: DetailRef): DetailProvider | undefined;
  list(): ReadonlyArray<DetailProvider>;
}

export function createDetailRegistry(): DetailRegistry {
  const providers: DetailProvider[] = [];
  return {
    register(provider) {
      if (!PROVIDER_ID_PATTERN.test(provider.id)) {
        throw new Error(`Invalid detail provider id: ${provider.id}`);
      }
      if (providers.some((existing) => existing.id === provider.id)) {
        throw new Error(`Duplicate detail provider id: ${provider.id}`);
      }
      providers.push(provider);
    },
    resolve(ref) {
      return providers.find((provider) => provider.canOpen(ref));
    },
    list() {
      return [...providers];
    },
  };
}
