import {
  BrandingResponseSchema,
  HealthResponseSchema,
  type BrandingResponse,
} from '@homelobby/shared';
import { mutationHeaders, readApiError } from './http';

export type BrandingKind = 'logo' | 'login-art';

async function readJsonResponse(response: Response): Promise<unknown> {
  if (!response.ok) {
    const { message } = await readApiError(response);
    throw new Error(
      message === `HTTP ${response.status}` ? `Request failed (${response.status})` : message,
    );
  }
  return (await response.json()) as unknown;
}

/** Current logo, login-art URLs, and logo scale from the public health endpoint. */
export async function fetchBranding(
  fetchImpl: typeof fetch = fetch,
): Promise<{ logoUrl: string | null; loginArtUrl: string | null; logoScale: number }> {
  const response = await fetchImpl('/api/health', { method: 'GET' });
  const data = HealthResponseSchema.parse(await readJsonResponse(response));
  return {
    logoUrl: data.appLogoUrl,
    loginArtUrl: data.loginArtUrl,
    logoScale: data.logoScale,
  };
}

/** Upload a custom logo or login background image via multipart FormData. */
export async function uploadBrandingAsset(
  kind: BrandingKind,
  file: File,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BrandingResponse> {
  const body = new FormData();
  body.append('file', file);
  const response = await fetchImpl(`/api/admin/branding/${kind}`, {
    method: 'POST',
    headers: mutationHeaders(csrfToken, false),
    body,
  });
  return BrandingResponseSchema.parse(await readJsonResponse(response));
}

/** Remove a custom logo or login background image and revert to the default. */
export async function resetBrandingAsset(
  kind: BrandingKind,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BrandingResponse> {
  const response = await fetchImpl(`/api/admin/branding/${kind}`, {
    method: 'DELETE',
    headers: mutationHeaders(csrfToken, false),
  });
  return BrandingResponseSchema.parse(await readJsonResponse(response));
}

/** Update the custom logo scale (0.5–2.5). */
export async function setLogoScale(
  scale: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BrandingResponse> {
  const response = await fetchImpl('/api/admin/branding/logo-scale', {
    method: 'PUT',
    headers: mutationHeaders(csrfToken),
    body: JSON.stringify({ scale }),
  });
  return BrandingResponseSchema.parse(await readJsonResponse(response));
}
