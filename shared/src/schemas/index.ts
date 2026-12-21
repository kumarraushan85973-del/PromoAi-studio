/**
 * Zod schemas shared by the API (validation) and the frontend (form validation).
 * Keeping one definition guarantees the client cannot submit what the server rejects.
 */

import { z } from 'zod';

export const emailSchema = z
  .string()
  .trim()
  .min(3, 'Email is required')
  .max(254, 'Email is too long')
  .email('Enter a valid email address')
  .transform((v) => v.toLowerCase());

export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
});

export const projectStatusSchema = z.enum([
  'DRAFT',
  'ANALYZING',
  'ANALYZED',
  'SCRIPT_GENERATED',
  'STORYBOARD_READY',
  'PRODUCING',
  'COMPLETED',
  'FAILED',
  'ARCHIVED',
]);

export const inputSourceTypeSchema = z.enum([
  'GITHUB',
  'ZIP',
  'PDF',
  'DOCX',
  'TEXT',
  'MARKDOWN',
  'DESCRIPTION',
]);

export const createProjectSchema = z.object({
  name: z.string().trim().min(2, 'Project name must be at least 2 characters').max(120),
  description: z.string().trim().max(4000).optional(),
  sourceType: inputSourceTypeSchema.optional(),
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    status: projectStatusSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });

export const projectListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
  status: projectStatusSchema.optional(),
  search: z.string().trim().max(120).optional(),
});

export const aspectRatioSchema = z.enum(['16:9', '9:16', '1:1', '4:5']);

export const createAvatarSchema = z.object({
  name: z.string().trim().min(2).max(80),
  gender: z.enum(['male', 'female', 'nonbinary']),
  appearance: z.string().trim().min(2).max(500),
  outfit: z.string().trim().min(2).max(300),
  background: z.string().trim().min(2).max(300),
  portraitFilePath: z.string().trim().max(500).optional(),
  consentConfirmed: z.literal(true, {
    message: 'You must confirm you are authorised to use this presenter image',
  }),
});

export const appSettingsSchema = z.object({
  executionMode: z.enum(['LOCAL', 'REMOTE_GPU']),
  theme: z.enum(['dark', 'system']),
  defaultLanguage: z.string().trim().min(2).max(20),
  defaultAspectRatio: aspectRatioSchema,
  telemetryEnabled: z.boolean(),
});

export type RegisterPayload = z.infer<typeof registerSchema>;
export type LoginPayload = z.infer<typeof loginSchema>;
export type CreateProjectPayload = z.infer<typeof createProjectSchema>;
export type UpdateProjectPayload = z.infer<typeof updateProjectSchema>;
export type ProjectListQueryPayload = z.infer<typeof projectListQuerySchema>;
export type CreateAvatarPayload = z.infer<typeof createAvatarSchema>;
export type AppSettingsPayload = z.infer<typeof appSettingsSchema>;
