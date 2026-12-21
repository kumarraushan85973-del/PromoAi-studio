/**
 * Project analysis orchestration (Phase 2).
 *
 * Runs synchronously: gather the source material, ask the adapter for an understanding,
 * persist the outcome honestly. A `ProjectAnalysis` row is written for every attempt,
 * including failed and `not_configured` ones, so the UI never shows a stale success.
 *
 * Redis is not required. When a queue is later enabled, `runProjectAnalysis` is the single
 * function a BullMQ worker would call.
 */

import { readFile } from 'node:fs/promises';
import type {
  AnalysisDetail,
  AnalysisSourceInput,
  GenerationResult,
  ProjectUnderstandingReport,
} from '@promoai/shared';
import { prisma, type PrismaClient } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { createChildLogger } from '../lib/logger.js';
import { badRequest, notFound } from '../lib/errors.js';
import { getAIServices } from '../ai/registry.js';
import { extractDocument } from '../ai/extract/document.js';
import { extractZipSafe, isDocumentLike } from '../ai/extract/zip.js';
import { readStoredFile } from './storage.service.js';

const logger = createChildLogger('analysis');

/** How much document text one analysis may read. */
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export interface PreparedSource {
  analysisSourceType: 'DESCRIPTION' | 'GITHUB' | 'PDF' | 'DOCX' | 'MARKDOWN' | 'TEXT' | 'ZIP';
  uploadedFileId: string | null;
  run: () => Promise<GenerationResult<ProjectUnderstandingReport>>;
}

interface ProjectContext {
  id: string;
  name: string;
  description: string | null;
  userId: string;
}

async function loadProject(projectId: string, userId: string): Promise<ProjectContext> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId, deletedAt: null },
    select: { id: true, name: true, description: true, userId: true },
  });
  if (!project) throw notFound('Project not found');
  return project;
}

/**
 * Turn the requested source into something the understanding adapter can run.
 * All validation lives here: unknown file, file from another project, unreadable archive.
 */
async function prepareSource(project: ProjectContext, source: AnalysisSourceInput): Promise<PreparedSource> {
  const services = getAIServices();

  if (source.kind === 'description') {
    if (!project.description || project.description.trim().length < 20) {
      throw badRequest(
        'This project has no description to analyse. Add one, upload documentation, or link a GitHub repository.',
      );
    }
    return {
      analysisSourceType: 'DESCRIPTION',
      uploadedFileId: null,
      run: () =>
        services.projectUnderstanding.analyzeDescription({
          description: project.description as string,
          projectName: project.name,
          context: { projectId: project.id, userId: project.userId },
        }),
    };
  }

  if (source.kind === 'github') {
    // Surface a bad URL as a 400 rather than a failed analysis row.
    try {
      services.githubAnalyzer.parseUrl(source.url);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Invalid repository URL');
    }
    return {
      analysisSourceType: 'GITHUB',
      uploadedFileId: null,
      run: () =>
        services.projectUnderstanding.analyzeGitHub({
          url: source.url,
          projectName: project.name,
          context: { projectId: project.id, userId: project.userId },
        }),
    };
  }

  const file = await prisma.uploadedFile.findFirst({
    where: { id: source.fileId, projectId: project.id, userId: project.userId },
    select: { id: true, storedPath: true, originalName: true, mimeType: true, sourceType: true },
  });
  if (!file) throw notFound('Uploaded file not found for this project');

  if (file.sourceType === 'ZIP') {
    return {
      analysisSourceType: 'ZIP',
      uploadedFileId: file.id,
      run: async () => {
        const archive = await readStoredFile(file.storedPath);
        return analyseArchive(archive, file.originalName, project);
      },
    };
  }

  return {
    analysisSourceType: file.sourceType as PreparedSource['analysisSourceType'],
    uploadedFileId: file.id,
    run: () =>
      services.projectUnderstanding.analyzeDocument({
        file: { path: file.storedPath, mimeType: file.mimeType, originalName: file.originalName },
        projectName: project.name,
        maxBytes: MAX_DOCUMENT_BYTES,
        context: { projectId: project.id, userId: project.userId },
      }),
  };
}

/**
 * Unpack an archive into memory (it is already bounded by MAX_UPLOAD_BYTES), concatenate
 * the document-like files, and hand the result to the LLM.
 */
async function analyseArchive(
  archive: Buffer,
  archiveName: string,
  project: ProjectContext,
): Promise<GenerationResult<ProjectUnderstandingReport>> {
  const env = getEnv();
  const warnings: string[] = [];

  // Extraction writes to a temp directory under storage, then is cleaned by the OS.
  const { mkdtemp, rm, readFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const workdir = await mkdtemp(join(tmpdir(), 'promoai-zip-'));
  try {
    const extracted = await extractZipSafe(archive, workdir, {
      maxEntries: 500,
      maxTotalBytes: env.MAX_ANALYSIS_BYTES,
      maxEntryBytes: 32 * 1024 * 1024,
    });
    warnings.push(...extracted.warnings);
    if (extracted.skipped > 0) {
      warnings.push(`${extracted.skipped} archive entries were skipped (binaries or dependency directories).`);
    }

    const readable = extracted.files.filter(isDocumentLike).slice(0, 40);
    const sections: string[] = [];
    let budget = env.MAX_ANALYSIS_BYTES;

    for (const relativePath of readable) {
      if (budget <= 0) {
        warnings.push('The archive exceeded the analysis budget; only the first files were read.');
        break;
      }
      try {
        const content = await readFile(join(workdir, relativePath));
        if (content.byteLength > budget) {
          warnings.push(`Stopped at ${relativePath}: analysis byte budget exhausted.`);
          break;
        }
        budget -= content.byteLength;
        sections.push(`## ${relativePath}\n${content.toString('utf8')}`);
      } catch {
        warnings.push(`Could not read ${relativePath} from the archive.`);
      }
    }

    if (sections.length === 0) {
      return {
        available: false,
        status: 'failed',
        provider: 'zip',
        reason: `No readable text files were found in ${archiveName}.`,
        durationMs: 0,
      };
    }

    const services = getAIServices();
    // Use the understanding adapter's document path so the same schema validation applies to
    // archive text; the archive's contents are the source material, not a user description.
    const result = await services.projectUnderstanding.analyzeDescription({
      description: sections.join('\n\n'),
      projectName: project.name,
      context: { projectId: project.id, userId: project.userId },
    });

    if (!result.available) return result;
    const merged = [...(result.warnings ?? []), ...warnings];
    return merged.length > 0 ? { ...result, warnings: merged } : result;
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Map a Prisma row to the API DTO, tolerating the Json column's untyped nature. */
export function toAnalysisDetail(row: {
  id: string;
  projectId: string;
  sourceType: string;
  status: string;
  report: unknown;
  summary: string | null;
  model: string | null;
  provider: string | null;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}): AnalysisDetail {
  const report = row.report as ProjectUnderstandingReport | null;
  return {
    id: row.id,
    projectId: row.projectId,
    sourceType: row.sourceType as AnalysisDetail['sourceType'],
    status: row.status as AnalysisDetail['status'],
    report: report && typeof report === 'object' ? report : null,
    summary: row.summary,
    model: row.model,
    provider: row.provider,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    warnings: [],
  };
}

export interface RunAnalysisResult {
  analysis: AnalysisDetail;
  /** Present when the analysis did not complete; mirrors the honest adapter result. */
  outcome: GenerationResult<ProjectUnderstandingReport>;
}

/**
 * Run one analysis and persist it. Never throws for adapter failures - those are recorded
 * on the row. Throws only for request-level problems (unknown project/file, bad URL).
 */
export async function runProjectAnalysis(input: {
  projectId: string;
  userId: string;
  source: AnalysisSourceInput;
  client?: PrismaClient;
}): Promise<RunAnalysisResult> {
  const db = input.client ?? prisma;
  const project = await loadProject(input.projectId, input.userId);
  const prepared = await prepareSource(project, input.source);

  const startedAt = new Date();
  const created = await db.projectAnalysis.create({
    data: {
      projectId: project.id,
      uploadedFileId: prepared.uploadedFileId,
      sourceType: prepared.analysisSourceType,
      status: 'RUNNING',
      startedAt,
    },
    select: { id: true },
  });

  await db.project.update({ where: { id: project.id }, data: { status: 'ANALYZING' } });

  let outcome: GenerationResult<ProjectUnderstandingReport>;
  try {
    outcome = await prepared.run();
  } catch (error) {
    outcome = {
      available: false,
      status: 'failed',
      provider: 'unknown',
      reason: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt.getTime(),
    };
  }

  const completedAt = new Date();

  if (outcome.available) {
    const report = outcome.output;
    const row = await db.projectAnalysis.update({
      where: { id: created.id },
      data: {
        status: 'COMPLETED',
        report: report as unknown as object,
        summary: report.summary,
        model: report.model,
        provider: outcome.provider,
        completedAt,
      },
    });
    await db.project.update({ where: { id: project.id }, data: { status: 'ANALYZED' } });
    logger.info({ projectId: project.id, analysisId: row.id }, 'analysis completed');
    return { analysis: { ...toAnalysisDetail(row), warnings: outcome.warnings ?? [] }, outcome };
  }

  const status = outcome.status === 'not_configured' ? 'NOT_CONFIGURED' : 'FAILED';
  const reason =
    outcome.status === 'not_configured'
      ? `${outcome.reason}${outcome.remedy ? ` ${outcome.remedy}` : ''}`
      : outcome.reason;

  const row = await db.projectAnalysis.update({
    where: { id: created.id },
    data: {
      status,
      provider: outcome.provider,
      errorMessage: reason,
      // No report is written for an unsuccessful run. Nothing is fabricated.
      completedAt,
    },
  });
  await db.project.update({ where: { id: project.id }, data: { status: 'FAILED' } });
  logger.warn({ projectId: project.id, status, reason }, 'analysis did not complete');

  return { analysis: { ...toAnalysisDetail(row), warnings: [] }, outcome };
}

/** Read a file from storage and extract its text without running the LLM. */
export async function previewDocumentText(storedPath: string, originalName: string) {
  const buffer = await readFile(storedPath);
  if (buffer.byteLength > MAX_DOCUMENT_BYTES) {
    throw badRequest(`File exceeds the ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB analysis limit.`);
  }
  return extractDocument({ path: storedPath, originalName, maxBytes: MAX_DOCUMENT_BYTES });
}
