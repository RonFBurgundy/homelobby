import {
  OnboardingAdminResponseSchema,
  OnboardingCardsResponseSchema,
  OnboardingDeleteResponseSchema,
  OnboardingDismissResponseSchema,
  type OnboardingAdminResponse,
  type OnboardingBulkUpdate,
  type OnboardingCard,
  type OnboardingCreate,
  type OnboardingTemplateUpdate,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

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
    { method: 'POST', headers: mutationHeaders(csrfToken, false) },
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
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return OnboardingAdminResponseSchema.parse(data);
}

/** Applies a bulk enable/disable or placement update to multiple templates at once. */
export async function bulkUpdateOnboarding(
  input: OnboardingBulkUpdate,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OnboardingAdminResponse> {
  const data = await requestJson(
    '/api/admin/onboarding/bulk',
    {
      method: 'POST',
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken, false),
    },
    fetchImpl,
  );
  OnboardingDeleteResponseSchema.parse(data);
}
