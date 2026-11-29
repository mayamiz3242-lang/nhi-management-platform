import { config as loadDotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { resolveDatabaseUrl } from './database-url.js';

export interface AppConfig {
  port: number;
  isProduction: boolean;
  databaseUrl: string;
  encryptionKey: Buffer;
  webDistPath: string;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

/** Throws on a missing or malformed secret, so the app fails fast before it starts. */
export function loadAppConfig(): AppConfig {
  // The repo-root .env, created by scripts/setup.mjs (decision S3).
  loadDotenv({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });

  const encryptionKey = Buffer.from(required('ENCRYPTION_KEY'), 'base64');
  if (encryptionKey.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, base64-encoded. Run `npm run setup`.');
  }

  return {
    port: Number(process.env['PORT'] ?? 3000),
    isProduction: process.env['NODE_ENV'] === 'production',
    databaseUrl: resolveDatabaseUrl(process.env['DATABASE_URL']),
    encryptionKey,
    // The Angular build output, served on the same origin (decision A7).
    webDistPath: fileURLToPath(new URL('../../../web/dist/web/browser', import.meta.url)),
  };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}. Run \`npm run setup\`.`);
  }
  return value;
}
