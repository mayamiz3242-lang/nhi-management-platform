import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Secrets live in the repo-root .env (created by scripts/setup.mjs).
config({ path: new URL('../../.env', import.meta.url), quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env['DATABASE_URL'] ?? 'file:./data/identityhub.db',
  },
});
