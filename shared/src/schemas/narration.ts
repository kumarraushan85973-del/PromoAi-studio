/**
 * Phase 4 - narration request schemas.
 */

import { z } from 'zod';

export const MIN_SPEECH_SPEED = 0.5;
export const MAX_SPEECH_SPEED = 2;

export const narrateSchema = z.object({
  storyboardId: z.uuid('Storyboard id must be a UUID'),
  voiceId: z.string().trim().min(1, 'Choose a voice').max(120),
  speed: z.coerce
    .number()
    .min(MIN_SPEECH_SPEED, `Speed must be at least ${MIN_SPEECH_SPEED}`)
    .max(MAX_SPEECH_SPEED, `Speed must be at most ${MAX_SPEECH_SPEED}`)
    .default(1),
  language: z.string().trim().min(2).max(20).default('en'),
});

export type NarratePayload = z.infer<typeof narrateSchema>;
