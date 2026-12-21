import {
  BrandingResponseSchema,
  HealthResponseSchema,
  type BrandingResponse,
} from '@homelobby/shared';

export type BrandingKind = 'logo' | 'login-art';

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string' &&
      body.error.trim().length > 0
    ) {
      return body.error;
    }
  } catch {
    // Non-JSON or empty error body; fall back to HTTP status.
  }

  return response.statusText.trim().length > 0
    ? `${response.status} ${response.statusText}`
    : `Request failed (${response.status})`;
}

async function readJsonResponse(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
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
    headers: { 'X-CSRF-Token': csrfToken },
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
    headers: { 'X-CSRF-Token': csrfToken },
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
    headers: { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scale }),
  });
  return BrandingResponseSchema.parse(await readJsonResponse(response));
}
