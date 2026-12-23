import { z } from 'zod';

export const BOOK_ROUTING_AUTO = 'auto' as const;

export const BookRoutingKindSchema = z.enum(['ebook', 'audiobook']);
export type BookRoutingKind = z.infer<typeof BookRoutingKindSchema>;

export const BookRoutingChoiceSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);
export type BookRoutingChoice = z.infer<typeof BookRoutingChoiceSchema>;

export const BookRoutingBackendOptionSchema = z.object({
  id: BookRoutingChoiceSchema,
  label: z.string().min(1).max(80),
});
export type BookRoutingBackendOption = z.infer<typeof BookRoutingBackendOptionSchema>;

export const BookRoutingKindRowSchema = z.object({
  kind: BookRoutingKindSchema,
  label: z.string().min(1).max(80),
  /** Effective preference for this kind: a configured backend id or `'auto'`. */
  selected: BookRoutingChoiceSchema,
  /** Backend chosen when in `'auto'` mode (lowest priority), or null when none is configured. */
  autoBackendId: BookRoutingChoiceSchema.nullable(),
  /** Label of the `'auto'` backend, or null when none is configured. */
  autoBackendLabel: z.string().min(1).max(80).nullable(),
  /** Configured backends that support this kind, in priority order. */
  backends: z.array(BookRoutingBackendOptionSchema),
});
export type BookRoutingKindRow = z.infer<typeof BookRoutingKindRowSchema>;

export const AdminBookRoutingResponseSchema = z.object({
  ebook: BookRoutingChoiceSchema,
  audiobook: BookRoutingChoiceSchema,
  fallback: z.boolean(),
  kinds: z.array(BookRoutingKindRowSchema),
  configuredBackends: z.array(BookRoutingBackendOptionSchema),
  /** True when at least one kind has two or more configured backends to choose between. */
  hasChoice: z.boolean(),
});
export type AdminBookRoutingResponse = z.infer<typeof AdminBookRoutingResponseSchema>;

export const UpdateBookRoutingRequestSchema = z
  .object({
    ebook: BookRoutingChoiceSchema.optional(),
    audiobook: BookRoutingChoiceSchema.optional(),
    fallback: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.ebook !== undefined || value.audiobook !== undefined || value.fallback !== undefined,
    { message: 'At least one field is required' },
  );
export type UpdateBookRoutingRequest = z.infer<typeof UpdateBookRoutingRequestSchema>;
