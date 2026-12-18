import { ZodError } from 'zod';
import type { AuthUser } from '@homelobby/shared';
import { filterVisible, type FeatureGate } from '../features/visibility.js';
import type { NativeQuotaContext } from '../quotas/native.js';
import type { AccountDataLogger, AccountDataRegistry } from './types.js';

export const ACCOUNT_DATA_TIMEOUT_MS = 8_000;

export interface LoadAccountDataOptions {
  readonly registry: AccountDataRegistry;
  readonly user: AuthUser;
  readonly quotaCtx: NativeQuotaContext;
  readonly log: AccountDataLogger;
  /** Providers whose features are switched off are not called. */
  readonly features?: FeatureGate;
  readonly timeoutMs?: number;
}

/** A schema failure is described by field path and code only: the message could echo upstream values. */
function describeFailure(reason: unknown): string {
  if (reason instanceof ZodError) {
    return `Invalid payload: ${reason.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.code}`).join('; ')}`;
  }
  return reason instanceof Error ? reason.message : 'Unknown error';
}

class AccountDataTimeoutError extends Error {
  constructor(providerId: string, timeoutMs: number) {
    super(`Account data provider ${providerId} timed out after ${timeoutMs}ms`);
  }
}

function withTimeout<T>(providerId: string, timeoutMs: number, work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new AccountDataTimeoutError(providerId, timeoutMs)), timeoutMs);
    // `work` may throw synchronously; that is a failure of this provider like any other.
    Promise.resolve()
      .then(work)
      .then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err: unknown) => {
          clearTimeout(timer);
          reject(err);
        },
      );
  });
}

/**
 * Loads every visible, configured provider in parallel, keyed by provider id. A provider that
 * fails, times out or returns nothing is logged by id and left out of the result.
 */
export async function loadAccountData(
  options: LoadAccountDataOptions,
): Promise<Record<string, unknown>> {
  const { registry, user, quotaCtx, log, features } = options;
  const timeoutMs = options.timeoutMs ?? ACCOUNT_DATA_TIMEOUT_MS;
  const providers = filterVisible(features, registry.list(), user).filter((p) => p.isConfigured());
  const settled = await Promise.allSettled(
    providers.map((p) => withTimeout(p.id, timeoutMs, () => p.load({ user, quotaCtx, log }).then((raw) => p.schema.parse(raw)))),
  );
  const out: Record<string, unknown> = {};
  settled.forEach((result, index) => {
    const provider = providers[index];
    if (!provider) return;
    if (result.status === 'rejected') {
      log.warn(
        {
          integration: provider.id,
          err: describeFailure(result.reason),
        },
        'Account data provider failed; omitting its data',
      );
      return;
    }
    if (result.value === undefined) return;
    out[provider.id] = result.value;
  });
  return out;
}
