/**
 * Phase 3 - Marketing script and storyboard schemas.
 *
 * The same discipline as Phase 2 applies: the LLM's reply is validated against these
 * schemas on the server before anything is persisted, and the client validates before
 * rendering. A reply that does not satisfy the schema is rejected, never coerced.
 */

import { z } from 'zod';

export const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:5'] as const;

export const SCRIPT_STYLES = ['energetic', 'calm', 'corporate', 'friendly', 'cinematic'] as const;

export const PRESENTER_GENDERS = ['male', 'female', 'any'] as const;

/** Duration bounds the video pipeline can actually deliver. */
export const MIN_SCRIPT_SECONDS = 10;
export const MAX_SCRIPT_SECONDS = 180;

export const scriptConfigSchema = z.object({
  durationSeconds: z.coerce
    .number()
    .int()
    .min(MIN_SCRIPT_SECONDS, `A promo must be at least ${MIN_SCRIPT_SECONDS} seconds`)
    .max(MAX_SCRIPT_SECONDS, `A promo must be at most ${MAX_SCRIPT_SECONDS} seconds`),
  language: z.string().trim().min(2).max(20).default('en'),
  presenterGender: z.enum(PRESENTER_GENDERS).default('any'),
  presenterAppearance: z.string().trim().max(500).default(''),
  style: z.enum(SCRIPT_STYLES).default('friendly'),
  tone: z.string().trim().max(200).default(''),
  targetAudience: z.string().trim().max(300).default(''),
  platform: z.string().trim().max(80).default('general'),
  aspectRatio: z.enum(ASPECT_RATIOS).default('16:9'),
});

export type ScriptConfigInput = z.infer<typeof scriptConfigSchema>;

/** The model's script shape. `fullText` and duration are derived, not trusted from the model. */
export const businessScriptDraftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  hook: z.string().trim().min(1).max(1200),
  body: z.string().trim().min(1).max(8000),
  callToAction: z.string().trim().min(1).max(600),
});

export type BusinessScriptDraft = z.infer<typeof businessScriptDraftSchema>;

/** A model's storyboard scene shape, before numbering and totals are applied. */
export const scenePlanDraftSchema = z.object({
  durationSeconds: z.coerce.number().min(1).max(60),
  dialogue: z.string().trim().max(2000).default(''),
  cameraFraming: z.string().trim().max(300).default(''),
  background: z.string().trim().max(300).default(''),
  visualInstructions: z.string().trim().max(1000).default(''),
  animationInstructions: z.string().trim().max(1000).default(''),
  onScreenText: z.string().trim().max(300).default(''),
  transition: z.string().trim().max(200).default(''),
  voiceOverInstructions: z.string().trim().max(500).default(''),
});

export const storyboardDraftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  scenes: z.array(scenePlanDraftSchema).min(1).max(30),
});

export type StoryboardDraft = z.infer<typeof storyboardDraftSchema>;

/** Request bodies. */
export const generateScriptSchema = z.object({
  config: scriptConfigSchema,
  /** Regenerate from the latest completed analysis rather than reusing the previous script. */
  analysisId: z.uuid().optional(),
});

export const generateStoryboardSchema = z.object({
  scriptId: z.uuid(),
  config: scriptConfigSchema,
});

export const approveSchema = z.object({ approved: z.literal(true) });

/** Optional user edits applied before approval. */
export const updateScriptSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    hook: z.string().trim().min(1).max(1200).optional(),
    body: z.string().trim().min(1).max(8000).optional(),
    callToAction: z.string().trim().min(1).max(600).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export type GenerateScriptPayload = z.infer<typeof generateScriptSchema>;
export type GenerateStoryboardPayload = z.infer<typeof generateStoryboardSchema>;
export type UpdateScriptPayload = z.infer<typeof updateScriptSchema>;
