import type { AuthUser } from '@homelobby/shared';
import type { FeatureScoped } from '../features/visibility.js';
import type { NativeQuotaContext } from '../quotas/native.js';

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface AccountDataLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface AccountDataContext {
  readonly user: AuthUser;
  /** Per-request memo: use `quotaCtx.once(key, ...)` for an upstream call the quota source also makes. */
  readonly quotaCtx: NativeQuotaContext;
  readonly log: AccountDataLogger;
}

/**
 * One integration's contribution to `GET /api/account/summary`, published under
 * `integrations[id]`. `load` must return data belonging to `ctx.user` only, validated with the
 * integration's own `schema`, and never a secret. A provider that
 * throws or runs past the timeout is logged by id and left out; it never fails the summary.
 * Adding an integration means writing one of these and one `register.accountData` hook.
 */
export interface AccountDataProvider extends FeatureScoped {
  /** The integration slug the payload is published under, unique across the registry. */
  readonly id: string;
  /**
   * Shape of the published payload. `loadAccountData` parses every result with it, so a provider
   * cannot publish an upstream field it did not declare (use a Zod object: it strips unknown keys).
   */
  readonly schema: { parse(data: unknown): unknown };
  isConfigured(): boolean;
  load(ctx: AccountDataContext): Promise<unknown>;
}

export interface AccountDataRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(provider: AccountDataProvider): void;
  list(): readonly AccountDataProvider[];
}
