/**
 * Prisma CLI configuration (Prisma 7).
 *
 * Prisma 7 removed `url` from the `datasource` block in schema.prisma: the CLI reads the
 * connection string from here, while the runtime client connects through a driver adapter
 * (see src/index.ts). Both read the same DATABASE_URL environment variable.
 */

import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
