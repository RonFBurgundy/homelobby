import { BOOK_ROUTING_AUTO } from '@homelobby/shared';
import type {
  BookFulfilmentBackend,
  BookFulfilmentRegistry,
  BookFulfilmentRoutingConfig,
} from './types.js';

const SLUG = /^[a-z][a-z0-9_-]{0,39}$/;

const DEFAULT_ROUTING: BookFulfilmentRoutingConfig = {
  ebook: BOOK_ROUTING_AUTO,
  audiobook: BOOK_ROUTING_AUTO,
  fallback: true,
};

export interface CreateBookFulfilmentRegistryOptions {
  /** Supplies the live admin routing choice; defaults to automatic priority routing with fallback on. */
  readonly getRouting?: () => BookFulfilmentRoutingConfig;
}

export function createBookFulfilmentRegistry(
  initial: readonly BookFulfilmentBackend[] = [],
  options: CreateBookFulfilmentRegistryOptions = {},
): BookFulfilmentRegistry {
  const backends = new Map<string, BookFulfilmentBackend>();
  const getRouting = options.getRouting ?? (() => DEFAULT_ROUTING);

  const listFor: BookFulfilmentRegistry['listFor'] = (kind) =>
    [...backends.values()]
      .filter((backend) => backend.kinds.includes(kind) && backend.isConfigured())
      .sort((a, b) => a.priority - b.priority);

  const select: BookFulfilmentRegistry['select'] = (kind) => {
    const configured = listFor(kind);
    if (configured.length === 0) return undefined;
    const preferred = getRouting()[kind];
    if (preferred !== BOOK_ROUTING_AUTO) {
      const match = configured.find((backend) => backend.id === preferred);
      if (match) return match;
    }
    return configured[0];
  };

  const candidates: BookFulfilmentRegistry['candidates'] = (kind) => {
    const configured = listFor(kind);
    if (configured.length === 0) return [];
    const primary = select(kind);
    if (!primary) return [];
    if (!getRouting().fallback) return [primary];
    return [primary, ...configured.filter((backend) => backend.id !== primary.id)];
  };

  const registry: BookFulfilmentRegistry = {
    register(backend): void {
      if (!SLUG.test(backend.id)) {
        throw new Error(`Invalid book fulfilment backend id: "${backend.id}"`);
      }
      if (backends.has(backend.id)) {
        throw new Error(`Book fulfilment backend already registered: ${backend.id}`);
      }
      backends.set(backend.id, backend);
    },
    list: () => [...backends.values()],
    listFor,
    get: (id) => backends.get(id),
    select,
    candidates,
  };
  for (const backend of initial) registry.register(backend);
  return registry;
}
