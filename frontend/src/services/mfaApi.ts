import {
  AuthCompleteResponseSchema,
  RecoveryCodesResponseSchema,
  TotpAdminListResponseSchema,
  TotpSetupResponseSchema,
  TotpStatusResponseSchema,
  type AuthCompleteResponse,
  type MfaVerifyRequest,
  type RecoveryCodesResponse,
  type TotpAdminListResponse,
  type TotpSetupResponse,
  type TotpStatusResponse,
} from '@homelobby/shared';
import { mutationHeaders, requestJson } from './http';

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/** Second step of sign-in: the code (or a recovery code) for the pending ticket cookie. */
export async function verifyMfa(
  proof: MfaVerifyRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<AuthCompleteResponse> {
  const data = await requestJson(
    '/api/auth/mfa/verify',
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(proof) },
    fetchImpl,
  );
  return AuthCompleteResponseSchema.parse(data);
}

export async function fetchTotpStatus(fetchImpl: typeof fetch = fetch): Promise<TotpStatusResponse> {
  const data = await requestJson('/api/account/totp', { method: 'GET' }, fetchImpl);
  return TotpStatusResponseSchema.parse(data);
}

export async function startTotpSetup(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TotpSetupResponse> {
  const data = await requestJson(
    '/api/account/totp/setup',
    { method: 'POST', headers: mutationHeaders(csrfToken) },
    fetchImpl,
  );
  return TotpSetupResponseSchema.parse(data);
}

export async function confirmTotpSetup(
  code: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RecoveryCodesResponse> {
  const data = await requestJson(
    '/api/account/totp/confirm',
    { method: 'POST', headers: mutationHeaders(csrfToken), body: JSON.stringify({ code }) },
    fetchImpl,
  );
  return RecoveryCodesResponseSchema.parse(data);
}

export async function disableTotp(
  proof: MfaVerifyRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestJson(
    '/api/account/totp/disable',
    { method: 'POST', headers: mutationHeaders(csrfToken), body: JSON.stringify(proof) },
    fetchImpl,
  );
}

export async function regenerateRecoveryCodes(
  proof: MfaVerifyRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RecoveryCodesResponse> {
  const data = await requestJson(
    '/api/account/totp/recovery-codes',
    { method: 'POST', headers: mutationHeaders(csrfToken), body: JSON.stringify(proof) },
    fetchImpl,
  );
  return RecoveryCodesResponseSchema.parse(data);
}

export async function fetchTotpAdminUsers(fetchImpl: typeof fetch = fetch): Promise<TotpAdminListResponse> {
  const data = await requestJson('/api/admin/users/totp', { method: 'GET' }, fetchImpl);
  return TotpAdminListResponseSchema.parse(data);
}

export async function resetUserTotp(
  userId: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestJson(
    `/api/admin/users/${encodeURIComponent(String(userId))}/totp/reset`,
    { method: 'POST', headers: mutationHeaders(csrfToken) },
    fetchImpl,
  );
}
