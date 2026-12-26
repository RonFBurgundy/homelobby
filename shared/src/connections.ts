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

export const ConnectionEnvKindSchema = z.enum(['url', 'secret', 'text']);
export type ConnectionEnvKind = z.infer<typeof ConnectionEnvKindSchema>;

/** An environment variable NAME and whether it is set. Never its value. */
export const ConnectionEnvVarSchema = z.object({
  name: z.string().min(1),
  required: z.boolean(),
  set: z.boolean(),
  /** What the value is, so a setup form can pick an input type: `secret` values are masked. */
  kind: ConnectionEnvKindSchema,
});
export type ConnectionEnvVar = z.infer<typeof ConnectionEnvVarSchema>;

/** One extra fact an integration reports about itself (admin only), e.g. a background job's health. */
export const ConnectionDetailSchema = z.object({
  label: z.string().min(1).max(60),
  value: z.string().min(1).max(120),
  tone: z.enum(['good', 'warn', 'neutral']),
});
export type ConnectionDetail = z.infer<typeof ConnectionDetailSchema>;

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
  /** True when a typed-value connection test can at least check that the address answers. */
  testable: z.boolean(),
  /** Extra health facts read from the service's health response; absent when it reports none. */
  details: z.array(ConnectionDetailSchema).optional(),
  /** Non-failing operational advisories (e.g. disabled upstream thumbnails); absent when none apply. */
  advisories: z.array(z.string().min(1).max(240)).optional(),
});
export type ConnectionItem = z.infer<typeof ConnectionItemSchema>;

export const ConnectionsResponseSchema = z.object({
  connections: z.array(ConnectionItemSchema),
});
export type ConnectionsResponse = z.infer<typeof ConnectionsResponseSchema>;

/** Values the admin typed into the setup form. Used once for the test, never stored or echoed. */
export const ConnectionTestRequestSchema = z.object({
  values: z
    .record(z.string(), z.string().max(512))
    .refine((o) => Object.keys(o).length <= 10, { message: 'Too many values' }),
});
export type ConnectionTestRequest = z.infer<typeof ConnectionTestRequestSchema>;

/**
 * `reachable` means the address answered but this integration cannot verify credentials from here.
 * `message` is a fixed server-side sentence; it never carries upstream text.
 */
export const ConnectionTestResponseSchema = z.object({
  result: z.enum([
    'ok',
    'reachable',
    'auth_failed',
    'unreachable',
    'unexpected_response',
    'blocked',
    'incomplete',
  ]),
  message: z.string(),
});
export type ConnectionTestResponse = z.infer<typeof ConnectionTestResponseSchema>;
