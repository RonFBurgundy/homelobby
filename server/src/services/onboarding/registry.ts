import {
  OnboardingActionSchema,
  OnboardingPlacementSchema,
  OnboardingTemplateIdSchema,
} from '@homelobby/shared';
import {
  validateOnboardingBody,
  validateOnboardingTitle,
  validateOnboardingUrl,
} from './markdown.js';
import type { OnboardingRegistry, OnboardingTemplate } from './types.js';

/** A template's `link` action points at a host outside the configured allowlist. */
export class OnboardingLinkHostError extends Error {
  readonly templateId: string;
  readonly host: string;

  constructor(templateId: string, host: string, message: string) {
    super(`Onboarding template ${templateId}: ${message}`);
    this.name = 'OnboardingLinkHostError';
    this.templateId = templateId;
    this.host = host;
  }
}

export interface CreateOnboardingRegistryOptions {
  /** Hosts allowed in copy links and `link` actions. */
  readonly linkHosts: readonly string[];
}

export function createOnboardingRegistry(options: CreateOnboardingRegistryOptions): OnboardingRegistry {
  const templates = new Map<string, OnboardingTemplate>();
  return {
    register(template): void {
      if (!OnboardingTemplateIdSchema.safeParse(template.id).success) {
        throw new Error(`Invalid onboarding template id: "${template.id}"`);
      }
      if (templates.has(template.id)) {
        throw new Error(`Onboarding template already registered: ${template.id}`);
      }
      if (!/^[a-z0-9][a-z0-9-]*$/.test(template.serviceSlug)) {
        throw new Error(`Invalid service slug on onboarding template ${template.id}`);
      }
      if (template.placements.length === 0) {
        throw new Error(`Onboarding template ${template.id} needs at least one placement`);
      }
      for (const placement of template.placements) {
        if (!OnboardingPlacementSchema.safeParse(placement).success) {
          throw new Error(`Invalid placement "${placement}" on onboarding template ${template.id}`);
        }
      }
      if (!OnboardingActionSchema.safeParse(template.action).success) {
        throw new Error(`Invalid action on onboarding template ${template.id}`);
      }
      if (template.action.type === 'link') {
        const result = validateOnboardingUrl(template.action.url, options.linkHosts);
        if (!result.ok) {
          throw new OnboardingLinkHostError(template.id, new URL(template.action.url).hostname, result.error);
        }
      }
      if (template.action.type === 'route') {
        const result = validateOnboardingUrl(template.action.route, options.linkHosts);
        if (!result.ok) {
          throw new Error(`Onboarding template ${template.id}: ${result.error}`);
        }
      }
      if (template.extraLinks) {
        for (const link of template.extraLinks) {
          if (link.label.trim().length === 0) {
            throw new Error(`Onboarding template ${template.id}: extra link label must not be empty`);
          }
          const result = validateOnboardingUrl(link.url, options.linkHosts);
          if (!result.ok) {
            if (link.url.startsWith('#/')) {
              throw new Error(`Onboarding template ${template.id}: ${result.error}`);
            }
            let host = '';
            try {
              host = new URL(link.url).hostname;
            } catch {
              throw new Error(`Onboarding template ${template.id}: ${result.error}`);
            }
            throw new OnboardingLinkHostError(template.id, host, result.error);
          }
        }
      }
      const title = validateOnboardingTitle(template.defaultTitle);
      if (!title.ok) {
        throw new Error(`Onboarding template ${template.id}: ${title.error}`);
      }
      const body = validateOnboardingBody(template.defaultBody, options.linkHosts);
      if (!body.ok) {
        throw new Error(`Onboarding template ${template.id}: ${body.error}`);
      }
      templates.set(template.id, template);
    },
    list(): readonly OnboardingTemplate[] {
      return [...templates.values()];
    },
    get(id): OnboardingTemplate | undefined {
      return templates.get(id);
    },
  };
}
