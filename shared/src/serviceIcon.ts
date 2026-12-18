import { z } from 'zod';

export const ServiceIconSchema = z.enum([
  'tv',
  'music',
  'film',
  'book',
  'headphones',
  'search',
  'server',
  'globe',
  'radio',
  'sparkles',
]);
export type ServiceIcon = z.infer<typeof ServiceIconSchema>;
