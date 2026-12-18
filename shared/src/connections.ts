import { z } from 'zod';

import { ServiceIconSchema } from './serviceIcon.js';

/**
 * `reachable` means the configured address answered; it does not prove the key or credentials work.
 */
export const ConnectionStateSchema = z.enum([
  'reachable',
  'unreachable',
  'configured',
  'incomplete',
  'not_configured',
]);
export type ConnectionState = z.infer<typeof ConnectionStateSchema>;

/** An environment variable NAME and whether it is set. Never its value. */
export const ConnectionEnvVarSchema = z.object({
  name: z.string().min(1),
  required: z.boolean(),
  set: z.boolean(),
});
export type ConnectionEnvVar = z.infer<typeof ConnectionEnvVarSchema>;

export const ConnectionItemSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  icon: ServiceIconSchema,
  state: ConnectionStateSchema,
  env: z.array(ConnectionEnvVarSchema),
  /** Feature ids this integration provides. */
  features: z.array(z.string()),
  checkedAt: z.string().nullable(),
});
export type ConnectionItem = z.infer<typeof ConnectionItemSchema>;

export const ConnectionsResponseSchema = z.object({
  connections: z.array(ConnectionItemSchema),
});
export type ConnectionsResponse = z.infer<typeof ConnectionsResponseSchema>;
