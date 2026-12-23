import { z } from 'zod';

/** Names land in emails and page titles, so control characters and line breaks are refused. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export const AppNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((v) => !CONTROL_CHARS.test(v), { message: 'Must not contain control characters or line breaks' });
export type AppName = z.infer<typeof AppNameSchema>;

export const PageIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
export type PageId = z.infer<typeof PageIdSchema>;

export const AdminGeneralSettingsSchema = z.object({
  appName: z.object({
    value: z.string().min(1),
    // An env value may hold anything config accepts, so this is not tightened.
    fallback: z.string().min(1),
    overridden: z.boolean(),
  }),
  /** null = automatic. */
  landingPage: PageIdSchema.nullable(),
  /** Admins must have an authenticator app set up before they can use admin features. */
  requireAdminMfa: z.boolean(),
  /** Skip HomeLobby's own authenticator step for sign-in providers that enforce a second factor themselves. */
  trustProviderMfa: z.boolean(),
});
export type AdminGeneralSettings = z.infer<typeof AdminGeneralSettingsSchema>;

export const UpdateGeneralSettingsSchema = z
  .object({
    appName: z
      .union([
        z.object({ source: z.literal('env') }).strict(),
        z.object({ source: z.literal('custom'), value: AppNameSchema }).strict(),
      ])
      .optional(),
    landingPage: PageIdSchema.nullable().optional(),
    requireAdminMfa: z.boolean().optional(),
    trustProviderMfa: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.appName !== undefined ||
      v.landingPage !== undefined ||
      v.requireAdminMfa !== undefined ||
      v.trustProviderMfa !== undefined,
    {
      message: 'At least one field is required',
    },
  );
export type UpdateGeneralSettings = z.infer<typeof UpdateGeneralSettingsSchema>;
