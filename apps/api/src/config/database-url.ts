import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Kept free of Nest imports: prisma.config.ts and the seed script use it too.
const API_DIR = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_DATABASE_URL = 'file:./data/identityhub.db';

/**
 * Makes a relative `file:` URL absolute under apps/api, so the Prisma CLI, the seed and the
 * server open the same SQLite file whatever directory they are started from.
 */
export function resolveDatabaseUrl(url = DEFAULT_DATABASE_URL): string {
  const path = url.replace(/^file:/, '');
  return `file:${isAbsolute(path) ? path : resolve(API_DIR, path)}`;
}
