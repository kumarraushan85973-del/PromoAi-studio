/**
 * Phase 2 - Project Intelligence schemas.
 *
 * The structured project understanding report is validated with the exact same schema on the
 * server (after the LLM answers) and on the client (before rendering). An LLM response that
 * does not satisfy this schema is rejected rather than coerced into something plausible.
 */

import { z } from 'zod';

export const projectFeaturesSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(1200),
  /** Quoted evidence from the source material. An empty list means "not grounded". */
  evidence: z.array(z.string().trim().min(1).max(400)).max(12),
});

export const projectUnderstandingReportSchema = z.object({
  summary: z.string().trim().min(1).max(4000),
  purpose: z.string().trim().min(1).max(2000),
  targetAudience: z.array(z.string().trim().min(1).max(200)).max(20),
  features: z.array(projectFeaturesSchema).max(30),
  technologies: z.array(z.string().trim().min(1).max(120)).max(60),
  architecture: z.string().trim().max(4000),
  mainBenefits: z.array(z.string().trim().min(1).max(600)).max(20),
  technicalCapabilities: z.array(z.string().trim().min(1).max(600)).max(30),
  /** Claims that are useful for marketing but not verifiable in the sources. */
  unverifiedClaims: z.array(z.string().trim().min(1).max(600)).max(20),
  confidence: z.enum(['low', 'medium', 'high']),
});

export type ProjectUnderstandingDraft = z.infer<typeof projectUnderstandingReportSchema>;

/** Where the analysis input came from. */
export const analysisSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('description') }),
  z.object({ kind: z.literal('file'), fileId: z.uuid('File id must be a UUID') }),
  z.object({
    kind: z.literal('github'),
    url: z
      .string()
      .trim()
      .max(300)
      .regex(/^https?:\/\/(www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/, {
        message: 'Enter a repository URL like https://github.com/owner/repo',
      }),
  }),
]);

export type AnalysisSourceInput = z.infer<typeof analysisSourceSchema>;

export const runAnalysisSchema = z.object({
  source: analysisSourceSchema,
});

export type RunAnalysisPayload = z.infer<typeof runAnalysisSchema>;

/** Allowed upload extensions mapped to the source type recorded in the database. */
export const UPLOAD_EXTENSIONS = {
  '.pdf': 'PDF',
  '.docx': 'DOCX',
  '.md': 'MARKDOWN',
  '.markdown': 'MARKDOWN',
  '.txt': 'TEXT',
  '.zip': 'ZIP',
} as const;

export type UploadExtension = keyof typeof UPLOAD_EXTENSIONS;
