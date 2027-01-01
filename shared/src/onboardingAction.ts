import { z } from 'zod';

export const OnboardingActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('flow'), flow: z.string().min(1).max(80) }),
  z.object({ type: z.literal('route'), route: z.string().min(3).max(200).startsWith('#/') }),
  z.object({ type: z.literal('guide'), guide: z.string().min(1).max(80) }),
  z.object({ type: z.literal('link'), url: z.string().url().max(500).startsWith('https://') }),
]);
export type OnboardingAction = z.infer<typeof OnboardingActionSchema>;
