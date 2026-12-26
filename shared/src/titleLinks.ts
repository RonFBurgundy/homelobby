import { z } from 'zod';

const SafeHttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          parsed.username === '' &&
          parsed.password === ''
        );
      } catch {
        return false;
      }
    },
    { message: 'URL must use http or https without credentials' },
  );

export const MAX_TITLE_LINK_TARGETS = 100;

export const TitleLinkTargetSchema = z
  .object({
    integration: z.string().trim().min(1).max(40),
    kind: z.string().trim().min(1).max(40),
    id: z.string().trim().min(1).max(200),
  })
  .strict();
export type TitleLinkTarget = z.infer<typeof TitleLinkTargetSchema>;

export const TitleLinkResolveRequestSchema = z
  .object({
    targets: z.array(TitleLinkTargetSchema).max(MAX_TITLE_LINK_TARGETS),
  })
  .strict();
export type TitleLinkResolveRequest = z.infer<typeof TitleLinkResolveRequestSchema>;

export const ResolvedTitleLinkSchema = z.object({
  integration: z.string().min(1),
  kind: z.string().min(1),
  id: z.string().min(1),
  url: SafeHttpUrlSchema.nullable(),
  label: z.string().min(1).nullable(),
});
export type ResolvedTitleLink = z.infer<typeof ResolvedTitleLinkSchema>;

export const TitleLinkResolveResponseSchema = z.object({
  links: z.array(ResolvedTitleLinkSchema),
});
export type TitleLinkResolveResponse = z.infer<typeof TitleLinkResolveResponseSchema>;
