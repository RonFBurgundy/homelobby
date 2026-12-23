import { z } from 'zod';

export const BANNER_SEVERITIES = ['info', 'warning', 'critical'] as const;
export const BannerSeveritySchema = z.enum(BANNER_SEVERITIES);
export type BannerSeverity = z.infer<typeof BannerSeveritySchema>;

export const BANNER_TITLE_MAX = 120;
export const BANNER_BODY_MAX = 1000;

/** One banner as the viewer sees it. `title` and `body` are plain text, never markup. */
export const BannerSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  severity: BannerSeveritySchema,
  title: z.string(),
  body: z.string().max(BANNER_BODY_MAX),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  /** True when the viewer can hide it; server-persisted for announcements, session-only otherwise. */
  dismissible: z.boolean(),
  /** True when dismissing is remembered by the server; false means the client hides it for the session. */
  persistentDismiss: z.boolean(),
});
export type Banner = z.infer<typeof BannerSchema>;

export const BannersResponseSchema = z.object({ banners: z.array(BannerSchema) });
export type BannersResponse = z.infer<typeof BannersResponseSchema>;

/** An admin-authored announcement. */
export const AnnouncementSchema = z.object({
  id: z.number().int(),
  severity: BannerSeveritySchema,
  title: z.string(),
  body: z.string(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  dismissible: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Announcement = z.infer<typeof AnnouncementSchema>;

export const AnnouncementListResponseSchema = z.object({ announcements: z.array(AnnouncementSchema) });
export type AnnouncementListResponse = z.infer<typeof AnnouncementListResponseSchema>;

const IsoInstantSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Must be a valid date');

const AnnouncementFieldsSchema = z
  .object({
    severity: BannerSeveritySchema,
    title: z.string().trim().min(1).max(BANNER_TITLE_MAX),
    body: z.string().trim().max(BANNER_BODY_MAX).default(''),
    startsAt: IsoInstantSchema.nullable().default(null),
    endsAt: IsoInstantSchema.nullable().default(null),
    dismissible: z.boolean().default(true),
  })
  .strict();

/** Create/update body. A window whose end is not after its start is rejected. */
export const AnnouncementInputSchema = AnnouncementFieldsSchema.refine(
  (v) => v.startsAt === null || v.endsAt === null || Date.parse(v.endsAt) > Date.parse(v.startsAt),
  { message: 'The end must be after the start', path: ['endsAt'] },
);
export type AnnouncementInput = z.infer<typeof AnnouncementInputSchema>;
