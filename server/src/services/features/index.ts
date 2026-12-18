import type { FeatureItem } from '@homelobby/shared';
import type { AppConfig } from '../../config.js';
import type { ClientRegistry, IntegrationDescriptor } from '../../integrations/types.js';

/** An app-owned feature that no integration descriptor provides. */
export interface ExtraFeature {
  readonly id: string;
  isConfigured(): boolean;
}

export interface FeatureService {
  /** Every declared feature id once, in first-declared order. Evaluated on each call. */
  list(): FeatureItem[];
  isAvailable(id: string): boolean;
}

export interface CreateFeatureServiceOptions {
  readonly descriptors: readonly IntegrationDescriptor[];
  readonly clients: ClientRegistry;
  readonly config: AppConfig;
  readonly extra?: readonly ExtraFeature[];
}

export function createFeatureService(options: CreateFeatureServiceOptions): FeatureService {
  const { descriptors, clients, config, extra = [] } = options;

  type Check = () => boolean;
  const order: string[] = [];
  const checks = new Map<string, Check[]>();
  const declare = (id: string, check: Check): void => {
    const existing = checks.get(id);
    if (existing) {
      existing.push(check);
      return;
    }
    order.push(id);
    checks.set(id, [check]);
  };

  for (const descriptor of descriptors) {
    for (const contribution of descriptor.features ?? []) {
      declare(contribution.id, () =>
        contribution.isConfigured({ client: clients.get(descriptor), config }),
      );
    }
  }
  for (const feature of extra) declare(feature.id, () => feature.isConfigured());

  const isAvailable = (id: string): boolean =>
    (checks.get(id) ?? []).some((check) => check());

  return {
    list: () => order.map((id) => ({ id, available: isAvailable(id) })),
    isAvailable,
  };
}
