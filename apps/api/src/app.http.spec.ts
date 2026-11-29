import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './app.module.js';
import type { AppConfig } from './config/app-config.js';
import { configureApp, NEST_APP_OPTIONS } from './configure-app.js';

const MIGRATIONS_DIR = fileURLToPath(new URL('../prisma/migrations', import.meta.url));
const JSON_PROBLEM = /application\/problem\+json/;

interface TestApp {
  app: INestApplication<App>;
  db: Database.Database;
  close: () => Promise<void>;
}

/** Boots the real app (same module and HTTP setup as main.ts) against a fresh, migrated SQLite file. */
async function bootApp(): Promise<TestApp> {
  const dir = mkdtempSync(join(tmpdir(), 'identityhub-test-'));
  const dbPath = join(dir, 'test.db');
  const db = new Database(dbPath);
  for (const migration of readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d/.test(name))
    .sort()) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, migration, 'migration.sql'), 'utf8'));
  }

  const config: AppConfig = {
    port: 0,
    isProduction: false,
    databaseUrl: `file:${dbPath}`,
    encryptionKey: randomBytes(32),
    webDistPath: join(dir, 'web'),
  };
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), {
    ...NEST_APP_OPTIONS,
    logger: false,
  });
  configureApp(app, config);
  await app.init();

  return {
    app,
    db,
    close: async () => {
      await app.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function cookies(response: request.Response): Record<string, string> {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  return Object.fromEntries((header ?? []).map((cookie) => [cookie.split('=')[0], cookie]));
}

describe('HTTP API (auth foundation)', () => {
  let t: TestApp;
  const credentials = { email: 'dana@identityhub.test', password: 'dana-demo-password' };

  beforeAll(async () => {
    t = await bootApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it('signs up, sets secure cookies, and ends the session on logout', async () => {
    const agent = request.agent(t.app.getHttpServer());

    const signUp = await agent.post('/api/v1/auth/signup').send(credentials).expect(201);
    expect(signUp.body).toMatchObject({ email: credentials.email });
    const set = cookies(signUp);
    expect(set['ih_session']).toMatch(/HttpOnly/);
    expect(set['ih_session']).toMatch(/SameSite=Lax/);
    expect(set['XSRF-TOKEN']).toBeDefined();
    expect(set['XSRF-TOKEN']).not.toMatch(/HttpOnly/);

    await agent
      .get('/api/v1/auth/me')
      .expect(200, { id: signUp.body.id, email: credentials.email });

    const sessionCookie = set['ih_session']!.split(';')[0]!;
    await agent.post('/api/v1/auth/logout').expect(204);

    // The old cookie must not work any more: the session was deleted on the server.
    const me = await request(t.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', sessionCookie)
      .expect(401);
    expect(me.headers['content-type']).toMatch(JSON_PROBLEM);
    expect(me.body.type).toBe('unauthenticated');
  });

  it('answers a wrong password and an unknown email identically', async () => {
    const server = t.app.getHttpServer();
    const frank = { email: 'frank@identityhub.test', password: 'frank-demo-password' };
    await request(server).post('/api/v1/auth/signup').send(frank).expect(201);
    await request(server).post('/api/v1/auth/login').send(frank).expect(200);

    const wrongPassword = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: frank.email, password: 'not-franks-password' })
      .expect(401);
    const unknownEmail = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@identityhub.test', password: 'not-franks-password' })
      .expect(401);
    expect(wrongPassword.body.type).toBe('invalid-credentials');
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it('rejects unknown fields such as tenantId', async () => {
    const response = await request(t.app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({ email: 'erin@identityhub.test', password: 'erin-demo-password', tenantId: 'x' })
      .expect(400);
    expect(response.body.type).toBe('validation-failed');
    expect(response.body.errors[0]).toEqual({ field: 'tenantId', message: 'Unknown field' });
  });

  it('refuses a body over 100 kB with 413', async () => {
    const response = await request(t.app.getHttpServer())
      .post('/api/v1/auth/signup')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a'.repeat(110_000) }))
      .expect(413);
    expect(response.body.type).toBe('payload-too-large');
  });

  it('answers malformed JSON with 400 bad-request', async () => {
    const response = await request(t.app.getHttpServer())
      .post('/api/v1/auth/signup')
      .set('Content-Type', 'application/json')
      .send('{bad')
      .expect(400);
    expect(response.body.type).toBe('bad-request');
  });

  it('refuses non-JSON bodies with 415, so HTML forms cannot post', async () => {
    const response = await request(t.app.getHttpServer())
      .post('/api/v1/auth/login')
      .type('form')
      .send(credentials)
      .expect(415);
    expect(response.body.type).toBe('unsupported-media-type');
  });

  it('answers unknown API routes with a 404 problem', async () => {
    const response = await request(t.app.getHttpServer()).get('/api/v1/no-such-route').expect(404);
    expect(response.headers['content-type']).toMatch(JSON_PROBLEM);
    expect(response.body.type).toBe('not-found');
  });

  it('refuses a valid API key on a session-only route with 403, and a bad one with 401', async () => {
    const key = `ihk_${randomBytes(32).toString('base64url')}`;
    t.db.exec(
      `INSERT INTO ServiceAccount (id, tenantId, name, scopes) VALUES ('sa-1', 'user-1', 'ci', 'findings:create');`,
    );
    t.db
      .prepare(
        `INSERT INTO ApiKey (id, tenantId, serviceAccountId, prefix, keyHash) VALUES ('key-1', 'user-1', 'sa-1', ?, ?)`,
      )
      .run(key.slice(0, 12), createHash('sha256').update(key).digest('hex'));

    const server = t.app.getHttpServer();
    const valid = await request(server)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${key}`)
      .expect(403);
    expect(valid.body.type).toBe('forbidden');
    const bad = await request(server)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ihk_bad')
      .expect(401);
    expect(bad.body.type).toBe('invalid-api-key');
  });
});

describe('HTTP API (rate limiting)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await bootApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it('limits login attempts to 10 per minute', async () => {
    const attempt = () =>
      request(t.app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'alice@identityhub.test', password: 'wrong' });
    for (let i = 0; i < 10; i++) {
      await attempt().expect(401);
    }
    const limited = await attempt().expect(429);
    expect(limited.body.type).toBe('rate-limited');
  });
});
