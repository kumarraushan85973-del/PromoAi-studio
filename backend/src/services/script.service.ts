/**
 * Marketing script orchestration (Phase 3).
 *
 * A script is always written from a completed Phase 2 analysis - never from raw text - so the
 * writer can only say what the analysis actually established. Every attempt that produces text
 * is stored as a new numbered version; nothing is overwritten, so an approved version cannot be
 * silently replaced by a regeneration.
 */

import type {
  BusinessScript,
  GenerationOutcome,
  GenerationResult,
  ProjectUnderstandingReport,
  ScenePlan,
  ScriptConfig,
  ScriptDetail,
  StoryboardDetail,
  UpdateScriptPayload,
} from '@promoai/shared';
import type { PrismaClient } from '@promoai/database';
import { prisma } from '@promoai/database';
import { createChildLogger } from '../lib/logger.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { getAIServices } from '../ai/registry.js';

const logger = createChildLogger('script');

function outcomeOf<T>(result: GenerationResult<T>): GenerationOutcome {
  if (result.available) {
    return { succeeded: true, status: 'completed', reason: null, remedy: null };
  }
  return {
    succeeded: false,
    status: result.status,
    reason: result.reason,
    remedy: result.remedy ?? null,
  };
}

interface ScriptRow {
  id: string;
  projectId: string;
  version: number;
  title: string;
  fullText: string;
  sections: unknown;
  config: unknown;
  language: string;
  durationSeconds: number | null;
  provider: string | null;
  model: string | null;
  isApproved: boolean;
  approvedAt: Date | null;
  createdAt: Date;
}

interface StoryboardRow {
  id: string;
  projectId: string;
  scriptId: string;
  version: number;
  title: string | null;
  scenes: unknown;
  totalDurationSeconds: number | null;
  provider: string | null;
  model: string | null;
  isApproved: boolean;
  approvedAt: Date | null;
  createdAt: Date;
}

/** The `sections` JSON column holds the hook/body/CTA split. */
function sectionsOf(row: ScriptRow): { hook: string; body: string; callToAction: string } {
  const value = row.sections as { hook?: unknown; body?: unknown; callToAction?: unknown } | null;
  return {
    hook: typeof value?.hook === 'string' ? value.hook : '',
    body: typeof value?.body === 'string' ? value.body : '',
    callToAction: typeof value?.callToAction === 'string' ? value.callToAction : '',
  };
}

export function toScriptDetail(row: ScriptRow): ScriptDetail {
  const sections = sectionsOf(row);
  return {
    id: row.id,
    projectId: row.projectId,
    version: row.version,
    title: row.title,
    hook: sections.hook,
    body: sections.body,
    callToAction: sections.callToAction,
    fullText: row.fullText,
    language: row.language,
    durationSeconds: row.durationSeconds,
    config: row.config as ScriptConfig,
    analysisId: null,
    provider: row.provider,
    model: row.model,
    isApproved: row.isApproved,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toStoryboardDetail(row: StoryboardRow, warnings: string[] = []): StoryboardDetail {
  const scenes = Array.isArray(row.scenes) ? (row.scenes as ScenePlan[]) : [];
  return {
    id: row.id,
    projectId: row.projectId,
    scriptId: row.scriptId,
    version: row.version,
    title: row.title,
    scenes,
    totalDurationSeconds: row.totalDurationSeconds,
    provider: row.provider,
    model: row.model,
    isApproved: row.isApproved,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    warnings,
  };
}

async function requireProject(projectId: string, userId: string, db: PrismaClient) {
  const project = await db.project.findFirst({
    where: { id: projectId, userId, deletedAt: null },
    select: { id: true, name: true, userId: true },
  });
  if (!project) throw notFound('Project not found');
  return project;
}

/**
 * Pick the analysis a script will be written from: an explicit id, or the newest completed one.
 * A script cannot be written without a completed analysis - that is the Phase 2 -> Phase 3 gate.
 */
async function loadAnalysis(
  projectId: string,
  userId: string,
  analysisId: string | undefined,
  db: PrismaClient,
): Promise<{ id: string; report: ProjectUnderstandingReport }> {
  // ProjectAnalysis has no userId column: ownership is asserted through the project relation.
  const owned = { projectId, project: { userId, deletedAt: null } };
  const where = analysisId
    ? { id: analysisId, ...owned, status: 'COMPLETED' as const }
    : { ...owned, status: 'COMPLETED' as const };

  const analysis = await db.projectAnalysis.findFirst({
    where,
    orderBy: { createdAt: 'desc' },
    select: { id: true, report: true },
  });

  if (!analysis) {
    if (analysisId) throw notFound('Completed analysis not found for this project');
    throw badRequest(
      'This project has no completed analysis. Analyse it first, then write a script.',
    );
  }

  const report = analysis.report as ProjectUnderstandingReport | null;
  if (!report || typeof report !== 'object') {
    throw badRequest('The stored analysis has no report. Run the analysis again.');
  }
  return { id: analysis.id, report };
}

export interface GenerateScriptResult {
  script: ScriptDetail | null;
  outcome: GenerationOutcome;
  warnings: string[];
}

export async function generateScript(input: {
  projectId: string;
  userId: string;
  config: ScriptConfig;
  analysisId?: string;
  client?: PrismaClient;
}): Promise<GenerateScriptResult> {
  const db = input.client ?? prisma;
  const project = await requireProject(input.projectId, input.userId, db);
  const analysis = await loadAnalysis(project.id, input.userId, input.analysisId, db);

  const result = await getAIServices().marketingScriptGenerator.generate({
    report: analysis.report,
    config: input.config,
    context: { projectId: project.id, userId: input.userId },
  });

  if (!result.available) {
    logger.warn({ projectId: project.id, status: result.status, reason: result.reason }, 'script generation failed');
    return { script: null, outcome: outcomeOf(result), warnings: [] };
  }

  const script: BusinessScript = result.output;
  const previous = await db.marketingScript.findFirst({
    where: { projectId: project.id },
    orderBy: { version: 'desc' },
    select: { version: true },
  });

  // A regeneration supersedes but never deletes: every version keeps its own row.
  const row = await db.marketingScript.create({
    data: {
      projectId: project.id,
      version: (previous?.version ?? 0) + 1,
      title: script.title,
      fullText: script.fullText,
      sections: {
        hook: script.hook,
        body: script.body,
        callToAction: script.callToAction,
        analysisId: analysis.id,
      } as unknown as object,
      config: input.config as unknown as object,
      language: input.config.language,
      durationSeconds: Math.round(script.estimatedDurationSeconds),
      provider: result.provider,
      model: script.model,
    },
  });

  await db.project.update({ where: { id: project.id }, data: { status: 'SCRIPT_GENERATED' } });
  logger.info({ projectId: project.id, scriptId: row.id, version: row.version }, 'script generated');

  const detail = toScriptDetail(row);
  return {
    script: { ...detail, analysisId: analysis.id },
    outcome: outcomeOf(result),
    warnings: result.warnings ?? [],
  };
}

export async function generateStoryboard(input: {
  projectId: string;
  userId: string;
  scriptId: string;
  config: ScriptConfig;
  client?: PrismaClient;
}): Promise<{ storyboard: StoryboardDetail | null; outcome: GenerationOutcome }> {
  const db = input.client ?? prisma;
  const project = await requireProject(input.projectId, input.userId, db);

  const scriptRow = await db.marketingScript.findFirst({
    where: { id: input.scriptId, projectId: project.id },
  });
  if (!scriptRow) throw notFound('Script not found for this project');

  // A storyboard belongs to a specific approved script version; regenerating from an
  // unapproved draft would let unapproved words reach the renderer.
  if (!scriptRow.isApproved) {
    throw badRequest('Approve the script before building a storyboard from it.');
  }

  const sections = sectionsOf(scriptRow as ScriptRow);
  const businessScript: BusinessScript = {
    title: scriptRow.title,
    hook: sections.hook,
    body: sections.body,
    callToAction: sections.callToAction,
    fullText: scriptRow.fullText,
    estimatedDurationSeconds: scriptRow.durationSeconds ?? input.config.durationSeconds,
    model: scriptRow.model ?? 'unknown',
  };

  const result = await getAIServices().storyboardGenerator.generate({
    script: businessScript,
    config: input.config,
    context: { projectId: project.id, userId: input.userId },
  });

  if (!result.available) {
    logger.warn({ projectId: project.id, status: result.status, reason: result.reason }, 'storyboard generation failed');
    return { storyboard: null, outcome: outcomeOf(result) };
  }

  const scenes = result.output;
  const previous = await db.storyboard.findFirst({
    where: { scriptId: scriptRow.id },
    orderBy: { version: 'desc' },
    select: { version: true },
  });

  const row = await db.storyboard.create({
    data: {
      projectId: project.id,
      scriptId: scriptRow.id,
      version: (previous?.version ?? 0) + 1,
      title: scriptRow.title,
      scenes: scenes as unknown as object,
      totalDurationSeconds: Math.round(scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0)),
      provider: result.provider,
      model: result.model ?? null,
    },
  });

  await db.project.update({ where: { id: project.id }, data: { status: 'STORYBOARD_READY' } });
  logger.info({ projectId: project.id, storyboardId: row.id }, 'storyboard generated');

  return {
    storyboard: toStoryboardDetail(row as StoryboardRow, result.warnings ?? []),
    outcome: outcomeOf(result),
  };
}

/** Apply user edits to an unapproved script. Approved scripts are immutable. */
export async function updateScript(input: {
  projectId: string;
  userId: string;
  scriptId: string;
  changes: UpdateScriptPayload;
  client?: PrismaClient;
}): Promise<ScriptDetail> {
  const db = input.client ?? prisma;
  const project = await requireProject(input.projectId, input.userId, db);
  const row = await db.marketingScript.findFirst({
    where: { id: input.scriptId, projectId: project.id },
  });
  if (!row) throw notFound('Script not found for this project');
  if (row.isApproved) {
    throw conflict('This script is approved and cannot be edited. Generate a new version instead.');
  }

  const current = sectionsOf(row as ScriptRow);
  const next = { ...current, ...input.changes };
  const fullText = [next.hook, next.body, next.callToAction]
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n\n');

  const updated = await db.marketingScript.update({
    where: { id: row.id },
    data: {
      title: input.changes.title ?? row.title,
      fullText,
      sections: { ...next, analysisId: (row.sections as { analysisId?: string } | null)?.analysisId },
    },
  });

  return toScriptDetail(updated);
}

/** Approve a script. Approval is the gate that allows storyboard generation. */
export async function approveScript(input: {
  projectId: string;
  userId: string;
  scriptId: string;
  client?: PrismaClient;
}): Promise<ScriptDetail> {
  const db = input.client ?? prisma;
  const project = await requireProject(input.projectId, input.userId, db);
  const row = await db.marketingScript.findFirst({
    where: { id: input.scriptId, projectId: project.id },
  });
  if (!row) throw notFound('Script not found for this project');
  if (row.isApproved) return toScriptDetail(row);

  // Only one approved script per project keeps "what will be filmed" unambiguous.
  await db.marketingScript.updateMany({
    where: { projectId: project.id, isApproved: true },
    data: { isApproved: false, approvedAt: null },
  });

  const updated = await db.marketingScript.update({
    where: { id: row.id },
    data: { isApproved: true, approvedAt: new Date() },
  });
  return toScriptDetail(updated);
}

/** Approve a storyboard. Video generation is blocked until this is true. */
export async function approveStoryboard(input: {
  projectId: string;
  userId: string;
  storyboardId: string;
  client?: PrismaClient;
}): Promise<StoryboardDetail> {
  const db = input.client ?? prisma;
  const project = await requireProject(input.projectId, input.userId, db);
  const row = await db.storyboard.findFirst({
    where: { id: input.storyboardId, projectId: project.id },
  });
  if (!row) throw notFound('Storyboard not found for this project');
  if (row.isApproved) return toStoryboardDetail(row);

  await db.storyboard.updateMany({
    where: { projectId: project.id, isApproved: true },
    data: { isApproved: false, approvedAt: null },
  });

  const updated = await db.storyboard.update({
    where: { id: row.id },
    data: { isApproved: true, approvedAt: new Date() },
  });
  return toStoryboardDetail(updated);
}
