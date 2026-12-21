import {
  OnboardingAdminResponseSchema,
  OnboardingCardsResponseSchema,
  OnboardingDeleteResponseSchema,
  OnboardingDismissResponseSchema,
  type OnboardingAdminResponse,
  type OnboardingCard,
  type OnboardingCreate,
  type OnboardingTemplateUpdate,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

export async function fetchOnboardingCards(
  placement: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OnboardingCard[]> {
  const data = await requestJson(
    `/api/onboarding/cards?placement=${encodeURIComponent(placement)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return OnboardingCardsResponseSchema.parse(data).cards;
}

export async function dismissOnboardingCard(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const data = await requestJson(
    `/api/onboarding/cards/${encodeURIComponent(id)}/dismiss`,
    { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
  OnboardingDismissResponseSchema.parse(data);
}

export async function fetchAdminOnboarding(
  fetchImpl: typeof fetch = fetch,
): Promise<OnboardingAdminResponse> {
  const data = await requestJson('/api/admin/onboarding', { method: 'GET' }, fetchImpl);
  return OnboardingAdminResponseSchema.parse(data);
}

export async function updateAdminOnboardingTemplate(
  templateId: string,
  input: OnboardingTemplateUpdate,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OnboardingAdminResponse> {
  const data = await requestJson(
    `/api/admin/onboarding/${encodeURIComponent(templateId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return OnboardingAdminResponseSchema.parse(data);
}

export async function createAdminOnboardingTemplate(
  input: OnboardingCreate,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OnboardingAdminResponse> {
  const data = await requestJson(
    '/api/admin/onboarding',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return OnboardingAdminResponseSchema.parse(data);
}

export async function deleteAdminOnboardingTemplate(
  templateId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const data = await requestJson(
    `/api/admin/onboarding/${encodeURIComponent(templateId)}`,
    {
      method: 'DELETE',
      headers: { 'X-CSRF-Token': csrfToken },
    },
    fetchImpl,
  );
  OnboardingDeleteResponseSchema.parse(data);
}
