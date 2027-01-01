import { z } from 'zod';

export const SavedItemKindSchema = z.string().min(1).max(40).regex(/^[a-z0-9][a-z0-9_-]*$/);
export type SavedItemKind = z.infer<typeof SavedItemKindSchema>;

export const SAVED_ITEM_KINDS = ['audiobook', 'book', 'comic', 'podcast'] as const;
export type KnownSavedItemKind = (typeof SAVED_ITEM_KINDS)[number];

export const SavedItemSchema = z.object({
  kind: SavedItemKindSchema,
  itemId: z.string().min(1).max(200),
  title: z.string().min(1).max(500),
  authors: z.array(z.string().max(200)).max(20),
  coverUrl: z.string().max(2000).nullable(),
  savedAt: z.string().min(1),
});
export type SavedItem = z.infer<typeof SavedItemSchema>;

export const SavedItemsResponseSchema = z.object({ items: z.array(SavedItemSchema) });
export type SavedItemsResponse = z.infer<typeof SavedItemsResponseSchema>;

export const SaveItemRequestSchema = z
  .object({
    kind: SavedItemKindSchema,
    itemId: z.string().min(1).max(200),
    title: z.string().min(1).max(500),
    authors: z.array(z.string().max(200)).max(20),
    coverUrl: z.string().max(2000).nullable(),
  })
  .strict();
export type SaveItemRequest = z.infer<typeof SaveItemRequestSchema>;
