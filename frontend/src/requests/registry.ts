import { isFeatureMet } from '../features/availability';
import type { RequestUiAdapter } from './types';
import { seerrRequestAdapter } from './adapters/seerr';
import { trackseerrRequestAdapter } from './adapters/trackseerr';
import { booksRequestAdapter } from './adapters/books';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class RequestUiRegistry {
  private readonly adapters = new Map<string, RequestUiAdapter>();

  register(adapter: RequestUiAdapter): this {
    if (!SLUG.test(adapter.id)) {
      throw new Error(`Invalid request adapter id "${adapter.id}": use a lowercase slug.`);
    }
    if (this.adapters.has(adapter.id)) {
      throw new Error(`Request adapter "${adapter.id}" is already registered.`);
    }
    if (adapter.domain.trim() === '' || adapter.label.trim() === '') {
      throw new Error(`Request adapter "${adapter.id}" needs a domain and a label.`);
    }
    this.adapters.set(adapter.id, adapter);
    return this;
  }

  get(id: string): RequestUiAdapter | undefined {
    return this.adapters.get(id);
  }

  /**
   * Adapters by ascending `order`; ties keep registration order. With `available`, only adapters
   * whose feature requirement is met, so a switched-off source never runs its hook or fetches.
   */
  list(available?: ReadonlySet<string>): readonly RequestUiAdapter[] {
    return [...this.adapters.values()]
      .filter((adapter) => available === undefined || isFeatureMet(adapter, available))
      .map((adapter, index) => ({ adapter, index }))
      .sort((a, b) => a.adapter.order - b.adapter.order || a.index - b.index)
      .map((entry) => entry.adapter);
  }
}

export function createRequestUiRegistry(): RequestUiRegistry {
  return new RequestUiRegistry();
}

export function createDefaultRequestUiRegistry(): RequestUiRegistry {
  return createRequestUiRegistry()
    .register(seerrRequestAdapter)
    .register(trackseerrRequestAdapter)
    .register(booksRequestAdapter);
}
