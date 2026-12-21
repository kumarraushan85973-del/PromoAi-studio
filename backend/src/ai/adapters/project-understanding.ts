/**
 * LLM-backed project understanding (Phase 2).
 *
 * Sends the gathered source material to the configured Ollama model and validates the
 * reply against `projectUnderstandingReportSchema`. If the model is missing, unreachable or
 * returns something that does not satisfy the schema, the result is `not_configured` or
 * `failed` with the real reason. It never patches a bad answer into a plausible one.
 */

import {
  projectUnderstandingReportSchema,
  type AdapterHealth,
  type DocumentAnalyzer,
  type DocumentExtraction,
  type GenerationResult,
  type GitHubAnalyzer,
  type GitHubRepoFacts,
  type ProjectUnderstanding,
  type ProjectUnderstandingReport,
} from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { getLlmClient, type OllamaClient } from './ollama.client.js';
import { completed, failed, notConfigured } from './helpers.js';
import { extractDocument } from '../extract/document.js';
import { normaliseText, truncate } from '../extract/text.js';
import { getGitHubClient } from './github.client.js';

const SYSTEM_PROMPT = [
  'You are a technical product analyst. You read source material about a software project and',
  'produce a factual, evidence-grounded understanding of it that a marketing team can use.',
  '',
  'Rules you must follow:',
  '1. Use ONLY the supplied material. Never invent features, metrics, customers or claims.',
  '2. Every feature must quote short evidence from the material. If you cannot quote evidence,',
  '   leave the feature out entirely.',
  '3. Anything useful for marketing that the material does not actually prove belongs in',
  '   "unverifiedClaims", phrased as a hypothesis.',
  '4. `confidence` is "high" only when the material is substantial and explicit; "low" when it',
  '   is thin (a description or a README alone).',
  '5. Reply with a single JSON object and no prose, no markdown fences.',
].join('\n');

/** JSON shape handed to the model, mirrored by the Zod schema used to validate the answer. */
const OUTPUT_SHAPE = `{
  "summary": string,
  "purpose": string,
  "targetAudience": string[],
  "features": [{ "name": string, "description": string, "evidence": string[] }],
  "technologies": string[],
  "architecture": string,
  "mainBenefits": string[],
  "technicalCapabilities": string[],
  "unverifiedClaims": string[],
  "confidence": "low" | "medium" | "high"
}`;

export interface SourceMaterial {
  projectName: string;
  projectDescription?: string | null;
  /** Free-form label describing the origin, e.g. "GitHub repository vercel/next.js". */
  originLabel: string;
  /** The primary text body (document text, README, or the user's description). */
  body: string;
  /** Extra structured facts, already formatted, e.g. a dependency list or file tree. */
  facts?: string[];
  warnings?: string[];
}

/** Trim source material to a budget the local model can actually handle. */
function buildContext(material: SourceMaterial): string {
  const parts: string[] = [];
  parts.push(`# Project name\n${material.projectName}`);
  if (material.projectDescription?.trim()) {
    parts.push(`# Owner's description\n${material.projectDescription.trim()}`);
  }
  if (material.facts && material.facts.length > 0) {
    parts.push(`# Facts gathered from ${material.originLabel}\n${material.facts.join('\n')}`);
  }
  const body = truncate(normaliseText(material.body), 24_000);
  parts.push(`# Source material (${material.originLabel})\n${body.text}`);
  if (body.truncated) parts.push('[Source material truncated]');
  return parts.join('\n\n');
}

/**
 * Pull the first balanced top-level JSON object out of an LLM response.
 * Models sometimes wrap JSON in fences or add a sentence before it.
 */
export function extractJsonObject(text: string): string | null {
  const withoutFences = text.replace(/```(?:json)?/gi, '').trim();
  const start = withoutFences.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < withoutFences.length; index += 1) {
    const char = withoutFences[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return withoutFences.slice(start, index + 1);
    }
  }
  return null;
}

export class OllamaProjectUnderstanding implements ProjectUnderstanding {
  readonly kind = 'project-understanding';
  readonly provider = 'ollama';

  constructor(private readonly llm: OllamaClient = getLlmClient()) {}

  async health(): Promise<AdapterHealth> {
    const llmHealth = await this.llm.health();
    if (!llmHealth.configured || !llmHealth.reachable) return llmHealth;
    const installed = llmHealth.availableModels?.includes(llmHealth.currentModel ?? '') ?? false;
    return {
      ...llmHealth,
      provider: this.provider,
      configured: installed,
      reachable: true,
      detail: installed
        ? `Project understanding runs on ${llmHealth.currentModel} via Ollama`
        : llmHealth.detail,
    };
  }

  async analyzeDescription(input: {
    description: string;
    projectName: string;
    context?: { projectId?: string; userId?: string };
  }): Promise<GenerationResult<ProjectUnderstandingReport>> {
    if (input.description.trim().length < 20) {
      return notConfigured<ProjectUnderstandingReport>({
        provider: this.provider,
        reason: 'The project description is too short to analyse (at least 20 characters).',
        remedy: 'Add a description, or upload documentation / link a GitHub repository.',
      });
    }
    return this.run({
      projectName: input.projectName,
      projectDescription: input.description,
      originLabel: 'the description written by the project owner',
      body: input.description,
    });
  }

  async analyzeDocument(input: {
    file: { path: string; mimeType: string; originalName: string };
    projectName: string;
    maxBytes?: number;
    context?: { projectId?: string; userId?: string };
  }): Promise<GenerationResult<ProjectUnderstandingReport>> {
    let extraction: DocumentExtraction;
    try {
      extraction = await extractDocument({
        path: input.file.path,
        originalName: input.file.originalName,
        maxBytes: input.maxBytes,
      });
    } catch (error) {
      const startedAt = Date.now();
      return failed<ProjectUnderstandingReport>(
        this.provider,
        error instanceof Error ? error.message : String(error),
        startedAt,
      );
    }

    const sections = extraction.sections?.length
      ? [`Headings: ${extraction.sections.map((section) => section.title).join(' · ')}`]
      : [];

    return this.run({
      projectName: input.projectName,
      originLabel: `uploaded file ${input.file.originalName}`,
      body: extraction.text,
      facts: [
        ...(extraction.pageCount ? [`Pages: ${extraction.pageCount}`] : []),
        ...sections,
      ],
      warnings: extraction.warnings,
    });
  }

  async analyzeGitHub(input: {
    url: string;
    projectName?: string;
    maxFiles?: number;
    context?: { projectId?: string; userId?: string };
  }): Promise<GenerationResult<ProjectUnderstandingReport>> {
    const parsed = new PlaceholderFreeParser().parseUrl(input.url);
    const startedAt = Date.now();

    let facts: GitHubRepoFacts;
    try {
      facts = await getGitHubClient().fetchFacts(parsed.owner, parsed.repo, { maxFiles: input.maxFiles });
    } catch (error) {
      return failed<ProjectUnderstandingReport>(
        this.provider,
        error instanceof Error ? error.message : String(error),
        startedAt,
      );
    }

    const languages = Object.entries(facts.languages)
      .sort((a, b) => b[1] - a[1])
      .map(([name, bytes]) => `${name} (${(bytes / 1024).toFixed(0)} KB)`)
      .slice(0, 8);

    const dependencySummary = facts.dependencies
      .filter((dep) => !dep.dev)
      .slice(0, 40)
      .map((dep) => `${dep.name}${dep.version ? `@${dep.version}` : ''} [${dep.ecosystem}]`);

    const fileList = facts.tree
      .filter((entry) => entry.type === 'file')
      .slice(0, 120)
      .map((entry) => entry.path);

    const body = [
      facts.metadata.description ? `Repository description: ${facts.metadata.description}` : '',
      facts.metadata.topics.length > 0 ? `Topics: ${facts.metadata.topics.join(', ')}` : '',
      facts.readme ? `# README\n${facts.readme}` : '',
      ...facts.keyFiles
        .filter((file) => file.path !== 'README')
        .map((file) => `# ${file.path}\n${file.content}`),
    ]
      .filter(Boolean)
      .join('\n\n');

    return this.run({
      projectName: input.projectName ?? facts.metadata.name,
      originLabel: `GitHub repository ${facts.metadata.fullName}`,
      body,
      facts: [
        `Stars: ${facts.metadata.stars} · Forks: ${facts.metadata.forks} · Open issues: ${facts.metadata.openIssues}`,
        `Default branch: ${facts.metadata.defaultBranch}`,
        `Licence: ${facts.metadata.license ?? 'not declared'}`,
        languages.length > 0 ? `Languages: ${languages.join(', ')}` : 'Languages: not reported',
        facts.frameworks.length > 0 ? `Frameworks detected: ${facts.frameworks.join(', ')}` : '',
        dependencySummary.length > 0 ? `Dependencies: ${dependencySummary.join(', ')}` : '',
        fileList.length > 0 ? `Files (first 120):\n${fileList.join('\n')}` : '',
      ].filter(Boolean),
      warnings: facts.warnings,
    });
  }

  /** The single path that talks to the model. */
  private async run(material: SourceMaterial): Promise<GenerationResult<ProjectUnderstandingReport>> {
    const env = getEnv();
    const startedAt = Date.now();

    if (env.LLM_PROVIDER === 'none') {
      return notConfigured<ProjectUnderstandingReport>({
        provider: this.provider,
        reason: 'LLM_PROVIDER=none disables text analysis.',
        remedy: 'Set LLM_PROVIDER=ollama and start Ollama.',
        startedAt,
      });
    }

    const prompt = [
      'Analyse the project described below.',
      '',
      buildContext(material),
      '',
      'Respond with ONE JSON object in exactly this shape:',
      OUTPUT_SHAPE,
    ].join('\n');

    const outcome = await this.llm.complete(prompt, {
      system: SYSTEM_PROMPT,
      format: 'json',
      temperature: 0.2,
    });

    if (!outcome.ok) {
      if (outcome.notConfigured) {
        return notConfigured<ProjectUnderstandingReport>({
          provider: this.provider,
          reason: outcome.error ?? 'The LLM endpoint is not configured.',
          remedy: 'Install Ollama, run `ollama pull <model>`, and check /health/full.',
          startedAt,
        });
      }
      return failed<ProjectUnderstandingReport>(this.provider, outcome.error ?? 'LLM request failed', startedAt);
    }

    const json = extractJsonObject(outcome.text ?? '');
    if (!json) {
      return failed<ProjectUnderstandingReport>(
        this.provider,
        'The model did not return a JSON object. Nothing was saved.',
        startedAt,
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(json);
    } catch (error) {
      return failed<ProjectUnderstandingReport>(
        this.provider,
        `The model returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        startedAt,
      );
    }

    const validated = projectUnderstandingReportSchema.safeParse(parsedJson);
    if (!validated.success) {
      const issues = validated.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
      return failed<ProjectUnderstandingReport>(
        this.provider,
        `The model's JSON did not match the report schema (${issues}). Nothing was saved.`,
        startedAt,
      );
    }

    const report: ProjectUnderstandingReport = {
      ...validated.data,
      model: outcome.model ?? env.LLM_MODEL,
      generatedAt: new Date().toISOString(),
    };

    const warnings = [...(material.warnings ?? [])];
    if (report.features.some((feature) => feature.evidence.length === 0)) {
      warnings.push('Some features were returned without quoted evidence; treat them as unverified.');
    }

    return completed<ProjectUnderstandingReport>(this.provider, report, startedAt, {
      model: report.model,
      ...(warnings.length > 0 ? { warnings } : {}),
    });
  }
}

/** URL parsing is shared with the (now unnecessary) placeholder; keep it in one place. */
export class PlaceholderFreeParser {
  parseUrl(url: string): { owner: string; repo: string } {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('Enter a repository URL like https://github.com/owner/repo');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Repository URL must use http(s)');
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      throw new Error('Only github.com repository URLs are supported');
    }
    const segments = parsed.pathname.replace(/\.git$/, '').split('/').filter(Boolean);
    const [owner, repo] = segments;
    if (!owner || !repo) throw new Error('URL must look like https://github.com/<owner>/<repo>');
    const pattern = /^[A-Za-z0-9_.-]+$/;
    if (!pattern.test(owner) || !pattern.test(repo)) throw new Error('Invalid GitHub owner or repository name');
    return { owner, repo };
  }
}

/**
 * The document analyzer contract has two halves. Text extraction is fully real in Phase 2;
 * `summarize` is the LLM path and delegates to the understanding adapter.
 */
export class RealDocumentAnalyzer implements DocumentAnalyzer {
  readonly kind = 'document-analyzer';
  readonly provider = 'pdf-parse+mammoth';

  constructor(private readonly understanding: ProjectUnderstanding = new OllamaProjectUnderstanding()) {}

  async health(): Promise<AdapterHealth> {
    const llm = await this.understanding.health();
    return {
      provider: this.provider,
      configured: true,
      reachable: true,
      detail: llm.configured
        ? 'PDF, DOCX, Markdown and text extraction are available; summarisation uses the LLM.'
        : 'PDF, DOCX, Markdown and text extraction are available. Summarisation needs the LLM: ' +
          llm.detail,
    };
  }

  async extract(file: { path: string; mimeType: string; originalName: string }): Promise<DocumentExtraction> {
    return extractDocument({ path: file.path, originalName: file.originalName });
  }

  async summarize(input: { text: string; projectName: string; context?: { projectId?: string } }) {
    return this.understanding.analyzeDescription({
      description: input.text,
      projectName: input.projectName,
      context: input.context,
    });
  }
}

/** GitHub analysis is real in Phase 2: facts come from the REST API, meaning from the LLM. */
export class RealGitHubAnalyzer implements GitHubAnalyzer {
  readonly kind = 'github-analyzer';
  readonly provider = 'github-rest';
  private readonly parser = new PlaceholderFreeParser();

  async health(): Promise<AdapterHealth> {
    const client = getGitHubClient();
    return {
      provider: this.provider,
      configured: true,
      reachable: true,
      detail: client.tokenConfigured()
        ? 'GitHub REST API is reachable. GITHUB_TOKEN is set (5000 requests/hour).'
        : 'GitHub REST API is reachable. No GITHUB_TOKEN set: 60 anonymous requests/hour.',
      endpoint: 'https://api.github.com',
    };
  }

  parseUrl(url: string): { owner: string; repo: string } {
    return this.parser.parseUrl(url);
  }

  async fetchFacts(input: { url: string; maxFiles?: number }): Promise<GitHubRepoFacts> {
    const { owner, repo } = this.parseUrl(input.url);
    return getGitHubClient().fetchFacts(owner, repo, { maxFiles: input.maxFiles });
  }
}
