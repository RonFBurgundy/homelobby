import type { WebhookAdapter, WebhookAdapterRegistry } from './types.js';

const SLUG = /^[a-z0-9_]{1,32}$/;

export function isWebhookSlug(value: string): boolean {
  return SLUG.test(value);
}

export function createWebhookAdapterRegistry(): WebhookAdapterRegistry {
  const adapters = new Map<string, WebhookAdapter>();
  return {
    register(adapter): void {
      if (!isWebhookSlug(adapter.integration)) {
        throw new Error(`Invalid webhook integration slug: "${adapter.integration}"`);
      }
      if (adapters.has(adapter.integration)) {
        throw new Error(`Webhook adapter already registered: ${adapter.integration}`);
      }
      adapters.set(adapter.integration, adapter);
    },
    list(): readonly WebhookAdapter[] {
      return [...adapters.values()];
    },
    get(integration): WebhookAdapter | undefined {
      return adapters.get(integration);
    },
  };
}
