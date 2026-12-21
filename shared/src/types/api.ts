/**
 * Route-level contracts shared by backend and frontend.
 */

import type {
  AnalysisStatus,
  AspectRatio,
  JobStatus,
  InputSourceType,
  ProjectStatus,
  UserRole,
} from './common.js';
import type { ProjectUnderstandingReport, ScenePlan, ScriptConfig } from './ai.js';
import type { VideoQualityReport } from './quality.js';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl: string | null;
  createdAt: string;
}

export interface AuthSession {
  token: string;
  expiresAt: string;
  user: PublicUser;
}

export interface UploadedFileSummary {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sourceType: InputSourceType;
  createdAt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  thumbnailUrl: string | null;
  sourceType: InputSourceType | null;
  createdAt: string;
  updatedAt: string;
  counts: {
    files: number;
    scripts: number;
    storyboards: number;
    videos: number;
  };
}

export interface AnalysisDetail {
  id: string;
  projectId: string;
  sourceType: InputSourceType;
  status: AnalysisStatus;
  /** Null unless the analysis genuinely completed; never populated with invented content. */
  report: ProjectUnderstandingReport | null;
  summary: string | null;
  model: string | null;
  provider: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  /** Non-fatal warnings collected while gathering the source material (e.g. skipped files). */
  warnings: string[];
}

export interface ProjectDetail extends ProjectSummary {
  files: UploadedFileSummary[];
  latestAnalysis: AnalysisDetail | null;
  /** Phase 3 - newest script and its newest storyboard, when they exist. */
  latestScript: ScriptDetail | null;
  latestStoryboard: StoryboardDetail | null;
  /** Phase 4 - newest narration for the project, when one was really produced. */
  latestNarration: NarrationDetail | null;
  /** Phase 5 - newest rendered video, when a file was really written. */
  latestVideo: VideoSummary | null;
}

// ---------------------------------------------------------------------------
// Phase 3 - scripts and storyboards
// ---------------------------------------------------------------------------

export interface ScriptDetail {
  id: string;
  projectId: string;
  version: number;
  title: string;
  hook: string;
  body: string;
  callToAction: string;
  fullText: string;
  language: string;
  durationSeconds: number | null;
  /** The config captured at generation time. */
  config: ScriptConfig;
  /** Which analysis the script was written from. */
  analysisId: string | null;
  provider: string | null;
  model: string | null;
  isApproved: boolean;
  approvedAt: string | null;
  createdAt: string;
}

export interface StoryboardDetail {
  id: string;
  projectId: string;
  scriptId: string;
  version: number;
  title: string | null;
  scenes: ScenePlan[];
  totalDurationSeconds: number | null;
  provider: string | null;
  model: string | null;
  /** Video generation is blocked until this is true. */
  isApproved: boolean;
  approvedAt: string | null;
  createdAt: string;
  warnings: string[];
}

/** Honest outcome of a generation attempt, mirroring the adapter contract. */
export interface GenerationOutcome {
  succeeded: boolean;
  status: 'completed' | 'not_configured' | 'failed';
  reason: string | null;
  remedy: string | null;
}

// ---------------------------------------------------------------------------
// Phase 4 - narration
// ---------------------------------------------------------------------------

export interface NarrationDetail {
  id: string;
  projectId: string;
  storyboardId: string;
  version: number;
  /** The exact text that was spoken, derived from approved scene dialogue. */
  text: string;
  /** Streaming URL for the produced audio file. */
  audioUrl: string;
  format: 'wav' | 'mp3';
  sampleRate: number | null;
  /** Measured with ffprobe from the produced file - never estimated. */
  durationSeconds: number;
  voiceId: string;
  speed: number;
  provider: string | null;
  model: string | null;
  createdAt: string;
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ProjectListQuery {
  page?: number;
  pageSize?: number;
  status?: ProjectStatus;
  search?: string;
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  sourceType?: InputSourceType;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string | null;
  status?: ProjectStatus;
}

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

/**
 * Capability matrix surfaced by GET /api/v1/system/capabilities.
 * The UI renders availability from this, so a missing engine is shown as unavailable
 * rather than presented as a working feature (Global Rule 10-11).
 */
export interface CapabilityMatrix {
  executionMode: 'LOCAL' | 'REMOTE_GPU';
  capabilities: Record<string, { available: boolean; provider: string | null; detail: string }>;
}

export interface DashboardStats {
  projects: { total: number; byStatus: Record<string, number> };
  videos: { total: number; byStatus: Record<string, number> };
  avatars: { total: number };
  storage: { usedBytes: number };
  recentProjects: ProjectSummary[];
  recentVideos: Array<{
    id: string;
    title: string;
    status: JobStatus;
    createdAt: string;
    projectId: string;
  }>;
}

export interface CreateAvatarInput {
  name: string;
  gender: 'male' | 'female' | 'nonbinary';
  appearance: string;
  outfit: string;
  background: string;
  portraitFilePath?: string;
  /** Explicit confirmation that the presenter image is authorised for use. */
  consentConfirmed: boolean;
}

export interface AvatarSummary {
  id: string;
  name: string;
  gender: string;
  appearance: string;
  outfit: string;
  background: string;
  previewUrl: string | null;
  status: 'AVAILABLE' | 'PROCESSING' | 'UNAVAILABLE';
  createdAt: string;
  /** Which engine drew the portrait, e.g. `ffmpeg-presenter-cpu`. Null before any render. */
  provider?: string | null;
}

export interface VideoSummary {
  id: string;
  projectId: string;
  title: string;
  status: JobStatus;
  aspectRatio: AspectRatio | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  mimeType: string;
  /** Streaming URL for the rendered file. */
  fileUrl: string;
  /**
   * Preview frame extracted from the file itself, or null when none could be produced
   * (or the row predates thumbnails). Never a placeholder image.
   */
  thumbnailUrl: string | null;
  /** Which compositor produced this file; never a generated-video model on this host. */
  provider: string;
  /** Phase 6 - the measured quality report, or null when the file has not been validated. */
  quality: VideoQualityReport | null;
  warnings: string[];
  createdAt: string;
}

export interface AppSettings {
  executionMode: 'LOCAL' | 'REMOTE_GPU';
  theme: 'dark' | 'system';
  defaultLanguage: string;
  defaultAspectRatio: AspectRatio;
  telemetryEnabled: boolean;
}
