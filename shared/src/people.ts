import { z } from 'zod';

const SafeImageUrlSchema = z
  .string()
  .refine(
    (value) => {
      if (value.startsWith('/api/')) return !value.startsWith('//');
      try {
        const u = new URL(value);
        return u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'imageUrl must be a same-origin /api/... path or an https URL' },
  )
  .nullable();

const PublicProfileUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => {
      try {
        const u = new URL(value);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'Link URL must use http or https' },
  );

export const PersonRoleSchema = z.enum([
  'actor',
  'director',
  'writer',
  'crew',
  'artist',
  'author',
  'narrator',
]);
export type PersonRole = z.infer<typeof PersonRoleSchema>;

export const PersonTitleRefSchema = z.object({
  provider: z.string().min(1),
  kind: z.string().min(1),
  id: z.string().min(1),
});
export type PersonTitleRef = z.infer<typeof PersonTitleRefSchema>;

export const PersonHitSchema = z.object({
  sourceId: z.string(),
  id: z.string().min(1).max(300),
  name: z.string().min(1),
  imageUrl: SafeImageUrlSchema,
  roles: z.array(PersonRoleSchema),
  knownFor: z.string().nullable(),
  openRef: PersonTitleRefSchema.nullable(),
});
export type PersonHit = z.infer<typeof PersonHitSchema>;

export const PersonCreditAvailabilitySchema = z.enum([
  'available',
  'partial',
  'requested',
  'requestable',
  'unknown',
]);
export type PersonCreditAvailability = z.infer<typeof PersonCreditAvailabilitySchema>;

export const PersonCreditSchema = z.object({
  ref: PersonTitleRefSchema,
  title: z.string().min(1),
  subtitle: z.string().nullable(),
  imageUrl: SafeImageUrlSchema,
  year: z.number().int().nullable(),
  mediaType: z.string(),
  availability: PersonCreditAvailabilitySchema,
  role: z.string().nullable(),
  seed: z.unknown().optional(),
});
export type PersonCredit = z.infer<typeof PersonCreditSchema>;

export const PersonRowSchema = z.object({
  key: z.string(),
  title: z.string(),
  credits: z.array(PersonCreditSchema),
});
export type PersonRow = z.infer<typeof PersonRowSchema>;

export const PersonFactSchema = z.object({
  label: z.string(),
  value: z.string(),
});
export type PersonFact = z.infer<typeof PersonFactSchema>;

export const PersonLinkSchema = z.object({
  label: z.string(),
  url: PublicProfileUrlSchema,
});
export type PersonLink = z.infer<typeof PersonLinkSchema>;

export const PersonPageSchema = z.object({
  sourceId: z.string(),
  id: z.string(),
  name: z.string(),
  imageUrl: SafeImageUrlSchema,
  bio: z.string().nullable(),
  facts: z.array(PersonFactSchema),
  roles: z.array(PersonRoleSchema),
  rows: z.array(PersonRowSchema),
  links: z.array(PersonLinkSchema),
});
export type PersonPage = z.infer<typeof PersonPageSchema>;

export const PeopleSearchSourceStatusSchema = z.object({
  id: z.string(),
  ok: z.boolean(),
});
export type PeopleSearchSourceStatus = z.infer<typeof PeopleSearchSourceStatusSchema>;

export const PeopleSearchResponseSchema = z.object({
  people: z.array(PersonHitSchema),
  sources: z.array(PeopleSearchSourceStatusSchema),
});
export type PeopleSearchResponse = z.infer<typeof PeopleSearchResponseSchema>;

export const PeopleSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
});
export type PeopleSearchQuery = z.infer<typeof PeopleSearchQuerySchema>;
