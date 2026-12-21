/**
 * Shared domain enums and value types.
 *
 * These mirror the Prisma schema (database/prisma/schema.prisma) and are the single
 * source of truth for the API contract consumed by the frontend.
 */

export const ExecutionMode = {
  LOCAL: 'LOCAL',
  REMOTE_GPU: 'REMOTE_GPU',
} as const;
export type ExecutionMode = (typeof ExecutionMode)[keyof typeof ExecutionMode];

export const UserRole = {
  USER: 'USER',
  ADMIN: 'ADMIN',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const ProjectStatus = {
  DRAFT: 'DRAFT',
  ANALYZING: 'ANALYZING',
  ANALYZED: 'ANALYZED',
  SCRIPT_GENERATED: 'SCRIPT_GENERATED',
  STORYBOARD_READY: 'STORYBOARD_READY',
  PRODUCING: 'PRODUCING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type ProjectStatus = (typeof ProjectStatus)[keyof typeof ProjectStatus];

export const InputSourceType = {
  GITHUB: 'GITHUB',
  ZIP: 'ZIP',
  PDF: 'PDF',
  DOCX: 'DOCX',
  TEXT: 'TEXT',
  MARKDOWN: 'MARKDOWN',
  DESCRIPTION: 'DESCRIPTION',
} as const;
export type InputSourceType = (typeof InputSourceType)[keyof typeof InputSourceType];

export const AnalysisStatus = {
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  NOT_CONFIGURED: 'NOT_CONFIGURED',
} as const;
export type AnalysisStatus = (typeof AnalysisStatus)[keyof typeof AnalysisStatus];

export const JobStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  NOT_CONFIGURED: 'NOT_CONFIGURED',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

export const AvatarStatus = {
  AVAILABLE: 'AVAILABLE',
  PROCESSING: 'PROCESSING',
  UNAVAILABLE: 'UNAVAILABLE',
} as const;
export type AvatarStatus = (typeof AvatarStatus)[keyof typeof AvatarStatus];

export const AspectRatio = {
  RATIO_16_9: '16:9',
  RATIO_9_16: '9:16',
  RATIO_1_1: '1:1',
  RATIO_4_5: '4:5',
} as const;
export type AspectRatio = (typeof AspectRatio)[keyof typeof AspectRatio];

/** Pixel dimensions for each supported aspect ratio at 1080p-class presets. */
export const ASPECT_RATIO_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
};

/** Health of a subsystem, reported honestly by the API. */
export const HealthState = {
  OK: 'ok',
  DEGRADED: 'degraded',
  UNAVAILABLE: 'unavailable',
  NOT_CONFIGURED: 'not_configured',
} as const;
export type HealthState = (typeof HealthState)[keyof typeof HealthState];

export interface HealthComponent {
  name: string;
  state: HealthState;
  detail: string;
  latencyMs?: number;
  /** Optional metadata, e.g. installed models or version strings. */
  meta?: Record<string, unknown>;
}

export interface HealthReport {
  status: HealthState;
  service: string;
  version: string;
  executionMode: ExecutionMode;
  uptimeSeconds: number;
  timestamp: string;
  components: HealthComponent[];
}

/** Standard API envelope. Every endpoint returns this shape. */
export interface ApiSuccess<T> {
  ok: true;
  data: T;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  /** Field-level validation issues, when applicable. */
  details?: Array<{ path: string; message: string }>;
}

export interface ApiFailure {
  ok: false;
  error: ApiErrorBody;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

/** Paginated list envelope. */
export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
