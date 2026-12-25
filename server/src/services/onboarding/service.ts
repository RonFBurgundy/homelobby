import type Database from 'better-sqlite3';
import type {
  AuthUser,
  OnboardingAdminResponse,
  OnboardingAdminTemplate,
  OnboardingCard,
} from '@homelobby/shared';
import { isVisible, type FeatureGate } from '../features/visibility.js';
import {
  listCustomTemplates,
  listDismissedTemplateIds,
  listOverrides,
  recordDismissal,
} from './store.js';
import type {
  OnboardingContext,
  OnboardingLogger,
  OnboardingProviders,
  OnboardingRegistry,
  OnboardingTemplate,
} from './types.js';

export const ONBOARDING_CHECK_BUDGET_MS = 2000;
export const ONBOARDING_CHECK_CACHE_TTL_MS = 60_000;

export interface CreateOnboardingServiceOptions {
  readonly registry: OnboardingRegistry;
  readonly db: Database.Database;
  readonly providers: OnboardingProviders;
  readonly log: OnboardingLogger;
  /** Cards of switched-off features are left out of the user-facing list (the admin list stays whole). */
  readonly features?: FeatureGate;
  readonly checkBudgetMs?: number;
  readonly cacheTtlMs?: number;
  /** Clock override for tests. */
  readonly now?: () => number;
}

export interface OnboardingService {
  cardsFor(user: AuthUser, placement: string): Promise<OnboardingCard[]>;
  /** Returns false when the template id is unknown. Idempotent. */
  dismiss(user: AuthUser, templateId: string): Promise<boolean>;
  adminList(user: AuthUser): Promise<OnboardingAdminResponse>;
}

export function createOnboardingService(options: CreateOnboardingServiceOptions): OnboardingService {
  const { registry, db, log } = options;
  const budgetMs = options.checkBudgetMs ?? ONBOARDING_CHECK_BUDGET_MS;
  const cacheTtlMs = options.cacheTtlMs ?? ONBOARDING_CHECK_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  /** Per-user check results; failures and timeouts are never cached. */
  const checkCache = new Map<string, { readonly value: boolean; readonly expiresAt: number }>();

  function invalidateUser(userId: number): void {
    const prefix = `${userId}:`;
    for (const key of checkCache.keys()) {
      if (key.startsWith(prefix)) {
        checkCache.delete(key);
      }
    }
  }

  /**
   * Run a check with a time budget; errors and timeouts yield `fallback` and are logged. On timeout the
   * context's `signal` is aborted so the upstream call is cancelled. `cache` reuses a recent result.
   */
  async function guarded(
    template: OnboardingTemplate,
    check: 'isApplicable' | 'isComplete',
    ctx: OnboardingContext,
    fallback: boolean,
    cache: boolean,
  ): Promise<boolean> {
    const fn = template[check];
    if (!fn) {
      return check === 'isApplicable';
    }
    const cacheKey = `${ctx.user.id}:${template.id}:${check}`;
    if (cache) {
      const hit = checkCache.get(cacheKey);
      if (hit && hit.expiresAt > now()) {
        return hit.value;
      }
    }
    let timer: NodeJS.Timeout | undefined;
    const controller = new AbortController();
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`timed out after ${budgetMs}ms`));
        }, budgetMs);
      });
      const callCtx: OnboardingContext = { ...ctx, signal: controller.signal };
      const value = await Promise.race([
        Promise.resolve().then(() => fn.call(template, callCtx)),
        timeout,
      ]);
      if (cache) {
        checkCache.set(cacheKey, { value, expiresAt: now() + cacheTtlMs });
      }
      return value;
    } catch (err) {
      log.warn(
        { templateId: template.id, check, err: err instanceof Error ? err.message : String(err) },
        'Onboarding template check failed',
      );
      return fallback;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  function contextFor(user: AuthUser): OnboardingContext {
    return { user, db, providers: options.providers };
  }

  function isEnabled(template: OnboardingTemplate, enabled: boolean | null | undefined): boolean {
    return enabled ?? template.enabledByDefault;
  }

  function allTemplates(): readonly OnboardingTemplate[] {
    const custom = listCustomTemplates(db, log).map(
      (c): OnboardingTemplate => ({
        id: c.id,
        serviceSlug: c.serviceSlug,
        placements: c.placements,
        defaultTitle: c.title,
        defaultBody: c.body,
        actionLabel: c.actionLabel,
        action: c.action,
        extraLinks: c.extraLinks,
        enabledByDefault: c.enabledByDefault,
        isApplicable: () => true,
      }),
    );
    return [...registry.list(), ...custom];
  }

  return {
    async cardsFor(user, placement): Promise<OnboardingCard[]> {
      const overrides = listOverrides(db, log);
      const dismissed = listDismissedTemplateIds(db, user.id);
      const ctx = contextFor(user);
      const candidates = allTemplates().filter((t) => {
        const override = overrides.get(t.id);
        const isCustom = !registry.get(t.id);
        const effectivePlacements = isCustom ? t.placements : (override?.placements ?? t.placements);
        return (
          effectivePlacements.includes(placement) &&
          isEnabled(t, override?.enabled) &&
          !dismissed.has(t.id) &&
          isVisible(options.features, t.featureIds, user)
        );
      });
      const results = await Promise.all(
        candidates.map(async (t): Promise<OnboardingCard | null> => {
          const applicable = await guarded(t, 'isApplicable', ctx, false, true);
          if (!applicable) {
            return null;
          }
          const complete = await guarded(t, 'isComplete', ctx, false, true);
          if (complete) {
            return null;
          }
          const override = overrides.get(t.id);
          const extraLinks = override?.extraLinks ?? t.extraLinks ?? [];
          return {
            id: t.id,
            serviceSlug: t.serviceSlug,
            placement,
            title: override?.title ?? t.defaultTitle,
            body: override?.body ?? t.defaultBody,
            actionLabel: override?.actionLabel ?? t.actionLabel,
            action: override?.action ?? t.action,
            ...(extraLinks.length > 0 ? { extraLinks: [...extraLinks] } : {}),
            dismissible: true,
          };
        }),
      );
      return results.filter((c): c is OnboardingCard => c !== null);
    },

    async dismiss(user, templateId): Promise<boolean> {
      const template =
        registry.get(templateId) ?? allTemplates().find((t) => t.id === templateId);
      if (!template) {
        return false;
      }
      recordDismissal(db, user.id, templateId);
      invalidateUser(user.id);
      if (template.onDismiss) {
        try {
          await template.onDismiss(contextFor(user));
        } catch (err) {
          // The local dismissal already holds; the upstream sync is best-effort.
          log.warn(
            { templateId, err: err instanceof Error ? err.message : String(err) },
            'Onboarding dismiss side effect failed',
          );
        }
      }
      return true;
    },

    async adminList(user): Promise<OnboardingAdminResponse> {
      const overrides = listOverrides(db, log);
      const ctx = contextFor(user);
      const entries = await Promise.all(
        allTemplates().map(async (t): Promise<[OnboardingTemplate, OnboardingAdminTemplate]> => {
          const override = overrides.get(t.id);
          const applicable = await guarded(t, 'isApplicable', ctx, false, false);
          const custom = !registry.get(t.id);
          const defaultPlacements = [...t.placements];
          const placements = custom
            ? defaultPlacements
            : [...(override?.placements ?? t.placements)];
          const placementsOverridden = !custom && override?.placements != null;
          const defaultExtraLinks = t.extraLinks ? [...t.extraLinks] : [];
          const extraLinks = override?.extraLinks ? [...override.extraLinks] : defaultExtraLinks;
          return [
            t,
            {
              id: t.id,
              placements,
              defaultPlacements,
              placementsOverridden,
              title: override?.title ?? t.defaultTitle,
              defaultTitle: t.defaultTitle,
              body: override?.body ?? t.defaultBody,
              defaultBody: t.defaultBody,
              enabled: isEnabled(t, override?.enabled),
              enabledByDefault: t.enabledByDefault,
              titleOverridden: override?.title != null,
              bodyOverridden: override?.body != null,
              actionLabel: override?.actionLabel ?? t.actionLabel,
              defaultActionLabel: t.actionLabel,
              action: override?.action ?? t.action,
              defaultAction: t.action,
              actionOverridden: override?.action != null,
              extraLinks,
              defaultExtraLinks,
              extraLinksOverridden: override?.extraLinks != null,
              custom,
              applicable,
            },
          ];
        }),
      );
      const bySlug = new Map<string, OnboardingAdminTemplate[]>();
      for (const [template, view] of entries) {
        const list = bySlug.get(template.serviceSlug) ?? [];
        list.push(view);
        bySlug.set(template.serviceSlug, list);
      }
      return {
        services: [...bySlug.entries()].map(([serviceSlug, templates]) => ({ serviceSlug, templates })),
      };
    },
  };
}
