export * from './types/common.js';
export * from './types/subtitles.js';
export * from './types/quality.js';
export * from './types/ai.js';
export * from './types/api.js';
export * from './schemas/index.js';
export * from './schemas/analysis.js';
export * from './schemas/script.js';
export * from './schemas/narration.js';

/** Product metadata shared by every layer. */
export const PRODUCT = {
  name: 'PromoAI Studio',
  tagline: 'Transform Your Projects Into Professional Videos With AI.',
  version: '0.1.0',
  phase: 3,
} as const;
