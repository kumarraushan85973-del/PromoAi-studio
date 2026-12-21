/**
 * AI service contracts.
 *
 * Every generation capability in PromoAI Studio is expressed here as an interface so the
 * concrete engine (Ollama, ComfyUI, LivePortrait, MuseTalk, Kokoro, Piper, ...) is
 * replaceable without touching call sites (Global Rule 7).
 *
 * CRITICAL (Global Rules 9-11): an implementation MUST NEVER fabricate a successful result.
 * When a backend is missing or unconfigured it must return a `GenerationResult` with
 * `available: false` and an explicit reason, or throw `AdapterNotConfiguredError`.
 */

import type { AspectRatio } from './common.js';

/** Where a generation request came from, for auditing and cost accounting. */
export interface GenerationContext {
  /** Correlation id propagated from the API request. */
  requestId?: string;
  /** Owner of the resource being generated. */
  userId?: string;
  projectId?: string;
}

export type GenerationStatus = 'completed' | 'not_configured' | 'failed';

/**
 * Discriminated result type. `available: false` means the engine could not run at all;
 * it is NOT an error and NOT a result. Callers must render it as "not configured".
 */
export type GenerationResult<T> =
  | {
      available: true;
      status: 'completed';
      output: T;
      provider: string;
      model?: string;
      durationMs: number;
      /** True when produced by a deterministic non-AI fallback explicitly allowed by the feature. */
      partial?: boolean;
      warnings?: string[];
    }
  | {
      available: false;
      status: 'not_configured' | 'failed';
      provider: string;
      reason: string;
      remedy?: string;
      durationMs: number;
    };

/** Raised when an adapter is asked to run without a configured backend. */
export class AdapterNotConfiguredError extends Error {
  readonly adapter: string;
  readonly remedy: string;

  constructor(adapter: string, reason: string, remedy: string) {
    super(reason);
    this.name = 'AdapterNotConfiguredError';
    this.adapter = adapter;
    this.remedy = remedy;
  }
}

export interface AdapterHealth {
  /** Identifier of the adapter implementation, e.g. `ollama`. */
  provider: string;
  configured: boolean;
  reachable: boolean;
  detail: string;
  /** Model identifiers the backend reports as installed, when it exposes them. */
  availableModels?: string[];
  currentModel?: string;
  endpoint?: string;
}

/** Base contract every AI adapter satisfies. */
export interface AIAdapter {
  readonly kind: string;
  readonly provider: string;
  /** Probe the backend. MUST NOT throw; must report failure honestly. */
  health(): Promise<AdapterHealth>;
}

// ---------------------------------------------------------------------------
// Phase 2 - Project intelligence
// ---------------------------------------------------------------------------

export interface DocumentExtraction {
  text: string;
  pageCount?: number;
  /** Sections detected by headings, if the format exposes them. */
  sections?: Array<{ title: string; content: string }>;
  truncated: boolean;
  warnings: string[];
}

export interface DocumentAnalyzer extends AIAdapter {
  readonly kind: 'document-analyzer';
  extract(file: { path: string; mimeType: string; originalName: string }): Promise<DocumentExtraction>;
  /** Summarise extracted text into a project understanding. */
  summarize(input: {
    text: string;
    projectName: string;
    context?: GenerationContext;
  }): Promise<GenerationResult<ProjectUnderstandingReport>>;
}

/** Optional tuning accepted by the real analyzers. Callers may omit all of it. */
export interface AnalyzeLimits {
  /** Byte ceiling for the file an analysis will read. */
  maxBytes?: number;
  /** How many repository files to hand the LLM. */
  maxFiles?: number;
}

export interface GitHubRepoMetadata {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  defaultBranch: string;
  stars: number;
  forks: number;
  openIssues: number;
  license: string | null;
  topics: string[];
  htmlUrl: string;
  createdAt: string;
  pushedAt: string | null;
}

export interface GitHubRepoFacts {
  metadata: GitHubRepoMetadata;
  languages: Record<string, number>;
  readme: string | null;
  /** Sanitised tree listing (paths only). */
  tree: Array<{ path: string; type: 'file' | 'dir'; size?: number }>;
  dependencies: { ecosystem: string; name: string; version: string; dev: boolean }[];
  frameworks: string[];
  /** Files chosen for LLM inspection, already fetched and truncated. */
  keyFiles: Array<{ path: string; content: string; truncated: boolean }>;
  warnings: string[];
}

export interface GitHubAnalyzer extends AIAdapter {
  readonly kind: 'github-analyzer';
  /** Parse and validate a GitHub URL. Throws on malformed input. */
  parseUrl(url: string): { owner: string; repo: string };
  fetchFacts(input: { url: string; maxFiles?: number }): Promise<GitHubRepoFacts>;
}

export interface ProjectFeatures {
  name: string;
  description: string;
  /** Confidence the claim is grounded in evidence found in the source material. */
  evidence: string[];
}

export interface ProjectUnderstandingReport {
  summary: string;
  purpose: string;
  targetAudience: string[];
  features: ProjectFeatures[];
  technologies: string[];
  architecture: string;
  mainBenefits: string[];
  technicalCapabilities: string[];
  /** Anything highlight-worthy but unverifiable in the sources. Must be labelled. */
  unverifiedClaims: string[];
  confidence: 'low' | 'medium' | 'high';
  model: string;
  generatedAt: string;
}

export interface ProjectUnderstanding extends AIAdapter {
  readonly kind: 'project-understanding';
  analyzeGitHub(
    input: AnalyzeLimits & { url: string; projectName?: string; context?: GenerationContext },
  ): Promise<GenerationResult<ProjectUnderstandingReport>>;
  analyzeDocument(
    input: AnalyzeLimits & {
      file: { path: string; mimeType: string; originalName: string };
      projectName: string;
      context?: GenerationContext;
    },
  ): Promise<GenerationResult<ProjectUnderstandingReport>>;
  analyzeDescription(input: {
    description: string;
    projectName: string;
    context?: GenerationContext;
  }): Promise<GenerationResult<ProjectUnderstandingReport>>;
}

// ---------------------------------------------------------------------------
// Phase 3 - Marketing content
// ---------------------------------------------------------------------------

export interface ScriptConfig {
  durationSeconds: number;
  language: string;
  presenterGender: 'male' | 'female' | 'any';
  presenterAppearance: string;
  style: 'energetic' | 'calm' | 'corporate' | 'friendly' | 'cinematic';
  tone: string;
  targetAudience: string;
  platform: string;
  aspectRatio: AspectRatio;
}

export interface ScenePlan {
  sceneNumber: number;
  durationSeconds: number;
  dialogue: string;
  cameraFraming: string;
  background: string;
  visualInstructions: string;
  animationInstructions: string;
  onScreenText: string;
  transition: string;
  voiceOverInstructions: string;
}

export interface MarketingScriptGenerator extends AIAdapter {
  readonly kind: 'marketing-script-generator';
  generate(input: {
    report: ProjectUnderstandingReport;
    config: ScriptConfig;
    context?: GenerationContext;
  }): Promise<GenerationResult<BusinessScript>>;
}

export interface BusinessScript {
  title: string;
  hook: string;
  body: string;
  callToAction: string;
  fullText: string;
  estimatedDurationSeconds: number;
  model: string;
}

export interface StoryboardGenerator extends AIAdapter {
  readonly kind: 'storyboard-generator';
  generate(input: {
    script: BusinessScript;
    config: ScriptConfig;
    context?: GenerationContext;
  }): Promise<GenerationResult<ScenePlan[]>>;
}

// ---------------------------------------------------------------------------
// Phase 4 - Presenter, voice
// ---------------------------------------------------------------------------

export interface AvatarSpec {
  gender: 'male' | 'female' | 'nonbinary';
  appearance: string;
  outfit: string;
  background: string;
}

export interface AvatarGenerator extends AIAdapter {
  readonly kind: 'avatar-generator';
  /**
   * Produce a still presenter portrait.
   *
   * `outputPath` is where the engine must write the image. A file-rendering engine (the CPU
   * presenter, FFmpeg) cannot produce anything without a destination, so callers always supply
   * one; engines that return bytes or a remote artefact may ignore it.
   */
  generatePortrait(input: {
    spec: AvatarSpec;
    outputPath?: string;
    label?: string;
    sublabel?: string;
    context?: GenerationContext;
  }): Promise<GenerationResult<{ imagePath: string; width: number; height: number }>>;
  /** Animate a portrait with an audio track (face only unless documented otherwise). */
  animate(input: {
    portraitPath: string;
    audioPath: string;
    /** Destination MP4 for a file-rendering engine. See `generatePortrait`. */
    outputPath?: string;
    expression?: 'neutral' | 'smile' | 'serious';
    enableGesture?: boolean;
    context?: GenerationContext;
  }): Promise<
    GenerationResult<{
      videoPath: string;
      hasAudio: boolean;
      animatedScope: 'face' | 'upper_body' | 'full_body';
      /**
       * How the picture was driven by the audio.
       *
       *  - `lip-sync`      a lip-sync model moved the mouth to match the phonemes (needs CUDA)
       *  - `audio-reactive` measured audio drives motion and a waveform, but the mouth does not
       *                     articulate speech. This is what a CPU-only host can do honestly.
       */
      animationMode?: 'lip-sync' | 'audio-reactive';
    }>
  >;
}

export interface VoiceSpec {
  voiceId: string;
  language: string;
  speed: number;
  pitch?: number;
  gender?: 'male' | 'female' | 'neutral';
}

export interface VoiceGenerator extends AIAdapter {
  readonly kind: 'voice-generator';
  listVoices(): Promise<GenerationResult<Array<{ id: string; name: string; language: string; gender: string }>>>;
  synthesize(input: {
    text: string;
    spec: VoiceSpec;
    context?: GenerationContext;
  }): Promise<GenerationResult<{ audioPath: string; durationSeconds: number; sampleRate: number; format: 'wav' | 'mp3' }>>;
}

// ---------------------------------------------------------------------------
// Phase 5 - Video
// ---------------------------------------------------------------------------

export type VideoGenerationMode =
  | 'text-to-video'
  | 'image-to-video'
  | 'presenter'
  | 'background'
  | 'product-demo'
  | 'animated-text'
  | 'transition'
  | 'upscale'
  | 'enhance'
  | 'subtitles';

export interface VideoGenerationRequest {
  mode: VideoGenerationMode;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  seed?: number;
  sourceImagePath?: string;
  sourceVideoPath?: string;
  context?: GenerationContext;
}

export interface VideoGenerationProgress {
  jobId: string;
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  /** 0-100, sourced from the real backend queue, never synthesised. */
  percent: number;
  message: string;
}

export interface VideoGenerator extends AIAdapter {
  readonly kind: 'video-generator';
  submit(request: VideoGenerationRequest): Promise<GenerationResult<{ jobId: string; remoteJobId: string }>>;
  poll(jobId: string): Promise<GenerationResult<VideoGenerationProgress>>;
  cancel(jobId: string): Promise<GenerationResult<{ cancelled: boolean }>>;
  /** Retrieve the finished artefact from the engine. */
  fetchOutput(jobId: string): Promise<GenerationResult<{ filePath: string; sizeBytes: number }>>;
}

/** Aggregated adapter registry, injected wherever generation is needed. */
export interface AIServiceRegistry {
  documentAnalyzer: DocumentAnalyzer;
  githubAnalyzer: GitHubAnalyzer;
  projectUnderstanding: ProjectUnderstanding;
  marketingScriptGenerator: MarketingScriptGenerator;
  storyboardGenerator: StoryboardGenerator;
  avatarGenerator: AvatarGenerator;
  voiceGenerator: VoiceGenerator;
  videoGenerator: VideoGenerator;
}
