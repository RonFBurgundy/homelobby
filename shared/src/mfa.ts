import { z } from 'zod';

/** Six digits from an authenticator app. Spaces and dashes are tolerated and stripped by the server. */
export const TotpCodeSchema = z.string().trim().min(6).max(12);

/** A recovery code as shown to the user (letters and digits, optionally grouped with a dash). */
export const RecoveryCodeSchema = z.string().trim().min(8).max(24);

export const MfaVerifyRequestSchema = z.union([
  z.object({ code: TotpCodeSchema }).strict(),
  z.object({ recoveryCode: RecoveryCodeSchema }).strict(),
]);
export type MfaVerifyRequest = z.infer<typeof MfaVerifyRequestSchema>;

export const TotpStatusResponseSchema = z.object({
  enabled: z.boolean(),
  /** True while a secret was generated but not yet confirmed with a code. */
  setupPending: z.boolean(),
  recoveryCodesRemaining: z.number().int().nonnegative(),
});
export type TotpStatusResponse = z.infer<typeof TotpStatusResponseSchema>;

export const TotpSetupResponseSchema = z.object({
  otpauthUri: z.string().min(1),
  secretBase32: z.string().min(16),
});
export type TotpSetupResponse = z.infer<typeof TotpSetupResponseSchema>;

export const TotpConfirmRequestSchema = z.object({ code: TotpCodeSchema }).strict();
export type TotpConfirmRequest = z.infer<typeof TotpConfirmRequestSchema>;

export const RecoveryCodesResponseSchema = z.object({
  recoveryCodes: z.array(z.string().min(1)).min(1),
});
export type RecoveryCodesResponse = z.infer<typeof RecoveryCodesResponseSchema>;

/** Disabling or regenerating needs proof of a current authenticator or recovery code. */
export const TotpProofRequestSchema = MfaVerifyRequestSchema;
export type TotpProofRequest = MfaVerifyRequest;

export const TotpAdminUserSchema = z.object({
  userId: z.number().int().positive(),
  username: z.string().min(1),
  role: z.enum(['admin', 'user']),
});
export type TotpAdminUser = z.infer<typeof TotpAdminUserSchema>;

export const TotpAdminListResponseSchema = z.object({ users: z.array(TotpAdminUserSchema) });
export type TotpAdminListResponse = z.infer<typeof TotpAdminListResponseSchema>;

export const MFA_SETUP_REQUIRED_CODE = 'mfa_setup_required';
