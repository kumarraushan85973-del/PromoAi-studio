import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Resolve workspace packages to their TypeScript sources so tests exercise the
    // current code without requiring a prior `npm run build`.
    alias: {
      '@promoai/database': fromHere('../database/src/index.ts'),
      '@promoai/shared': fromHere('../shared/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
    fileParallelism: false,
    reporters: ['default'],
  },
});
