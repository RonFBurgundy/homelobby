import { z } from 'zod';

/** `email` is the default in force, `fallback` the built-in one, `overridden` whether an admin set it. */
export const AdminNotificationDefaultSchema = z.object({
  source: z.string(),
  label: z.string(),
  email: z.boolean(),
  fallback: z.boolean(),
  overridden: z.boolean(),
});
export type AdminNotificationDefault = z.infer<typeof AdminNotificationDefaultSchema>;

export const AdminNotificationDefaultsSchema = z.object({
  emailConfigured: z.boolean(),
  sources: z.array(AdminNotificationDefaultSchema),
});
export type AdminNotificationDefaults = z.infer<typeof AdminNotificationDefaultsSchema>;

/** null resets to the built-in default. */
export const UpdateNotificationDefaultSchema = z.object({ email: z.boolean().nullable() }).strict();
export type UpdateNotificationDefault = z.infer<typeof UpdateNotificationDefaultSchema>;
