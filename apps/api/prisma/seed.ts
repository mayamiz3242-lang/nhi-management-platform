// Seeds two demo users so a reviewer can log in straight away and check that
// their data stays isolated (decision P7). These are local test credentials only.
import { config } from 'dotenv';
import argon2 from 'argon2';
import { fileURLToPath } from 'node:url';
import { resolveDatabaseUrl } from '../src/config/database-url.js';
import { createPrismaClient } from '../src/prisma/create-prisma-client.js';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

export const DEMO_USERS = [
  { email: 'alice@identityhub.test', password: 'alice-demo-password' },
  { email: 'bob@identityhub.test', password: 'bob-demo-password' },
];

const prisma = createPrismaClient(resolveDatabaseUrl(process.env['DATABASE_URL']));

for (const user of DEMO_USERS) {
  const existing = await prisma.user.findUnique({ where: { email: user.email } });
  if (!existing) {
    await prisma.user.create({
      data: { email: user.email, passwordHash: await argon2.hash(user.password) },
    });
    console.log(`[seed] Created demo user ${user.email}`);
  }
}

await prisma.$disconnect();
