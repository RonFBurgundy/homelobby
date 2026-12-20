import type { AuthUser } from '@homelobby/shared';

/** The slice of the feature service that shared lists and routes consume. */
export interface FeatureGate {
  canUse(ids: readonly string[], user?: AuthUser): boolean;
}

/** `FeatureGate` plus the stricter "configured and on" check used by lists shown to users. */
export interface AvailabilityGate extends FeatureGate {
  anyAvailable(ids: readonly string[], user?: AuthUser): boolean;
}

/** An adapter (request source, issue provider, stat provider, onboarding template) tied to features. */
export interface FeatureScoped {
  /** Absent means always shown. Hidden only while EVERY listed feature is switched off. */
  readonly featureIds?: readonly string[];
}

export const FEATURE_DISABLED_CODE = 'feature_disabled';
export const FEATURE_DISABLED_BODY = {
  error: 'This feature is turned off',
  code: FEATURE_DISABLED_CODE,
} as const;

/** Anything that can send a status and a body (a Fastify reply). */
interface Refusable<R> {
  code(status: number): { send(body: unknown): R };
}

/** The one 403 answer for a switched-off feature, shared by the guard and every in-route check. */
export function sendFeatureDisabled<R>(reply: Refusable<R>): R {
  return reply.code(403).send({ ...FEATURE_DISABLED_BODY });
}

/** Evaluated at call time, so a switch applies without a restart. No gate means nothing is hidden. */
export function isVisible(
  gate: FeatureGate | undefined,
  ids: readonly string[] | undefined,
  user?: AuthUser,
): boolean {
  if (!gate || !ids || ids.length === 0) return true;
  return gate.canUse(ids, user);
}

export function filterVisible<T extends FeatureScoped>(
  gate: FeatureGate | undefined,
  adapters: readonly T[],
  user?: AuthUser,
): T[] {
  return adapters.filter((adapter) => isVisible(gate, adapter.featureIds, user));
}
