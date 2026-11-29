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

describe('HTTP API (Jira connection)', () => {
  let t: TestApp;
  const connectBody = {
    siteUrl: 'acme.atlassian.net',
    email: 'alice@example.com',
    apiToken: 'atlassian-token-123',
  };

  beforeAll(async () => {
    t = await bootApp();
  });

  afterAll(async () => {
    await t.close();
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Signs up a fresh user on the agent and returns the CSRF token Angular would send back. */
  async function signUp(agent: ReturnType<typeof request.agent>, email: string): Promise<string> {
    const response = await agent
      .post('/api/v1/auth/signup')
      .send({ email, password: 'demo-password-123' })
      .expect(201);
    return cookies(response)['XSRF-TOKEN']!.split(';')[0]!.split('=')[1]!;
  }

  function stubJira() {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ accountId: 'acc-1', displayName: 'Alice A.' })),
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('requires the CSRF header on state-changing session requests', async () => {
    const agent = request.agent(t.app.getHttpServer());
    await signUp(agent, 'csrf@identityhub.test');
    const fetch = stubJira();

    const missing = await agent.put('/api/v1/jira/connection').send(connectBody).expect(403);
    expect(missing.body.type).toBe('csrf-check-failed');
    const wrong = await agent
      .put('/api/v1/jira/connection')
      .set('X-XSRF-TOKEN', 'not-the-token')
      .send(connectBody)
      .expect(403);
    expect(wrong.body.type).toBe('csrf-check-failed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a non-Jira site without making an outbound request', async () => {
    const agent = request.agent(t.app.getHttpServer());
    const csrf = await signUp(agent, 'ssrf@identityhub.test');
    const fetch = stubJira();

    const response = await agent
      .put('/api/v1/jira/connection')
      .set('X-XSRF-TOKEN', csrf)
      .send({ ...connectBody, siteUrl: 'http://169.254.169.254' })
      .expect(400);
    expect(response.body.errors[0].field).toBe('siteUrl');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('passes Jira’s Retry-After through on a 429', async () => {
    const agent = request.agent(t.app.getHttpServer());
    const csrf = await signUp(agent, 'retry@identityhub.test');
    stubJira();
    await agent
      .put('/api/v1/jira/connection')
      .set('X-XSRF-TOKEN', csrf)
      .send(connectBody)
      .expect(200);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '30' } })),
    );

    const response = await agent.get('/api/v1/jira/projects').expect(429);
    expect(response.headers['retry-after']).toBe('30');
    expect(response.body.type).toBe('jira-rate-limited');
  });

  it('connects, never returns the token, and keeps each user’s connection separate', async () => {
    const alice = request.agent(t.app.getHttpServer());
    const bob = request.agent(t.app.getHttpServer());
    const aliceCsrf = await signUp(alice, 'alice-jira@identityhub.test');
    await signUp(bob, 'bob-jira@identityhub.test');
    stubJira();

    const connected = await alice
      .put('/api/v1/jira/connection')
      .set('X-XSRF-TOKEN', aliceCsrf)
      .send(connectBody)
      .expect(200);
    expect(connected.body).toMatchObject({
      connected: true,
      siteUrl: 'https://acme.atlassian.net',
    });
    const status = await alice.get('/api/v1/jira/connection').expect(200);
    expect(JSON.stringify([connected.body, status.body])).not.toContain(connectBody.apiToken);

    await bob.get('/api/v1/jira/connection').expect(200, { connected: false });
    const bobProjects = await bob.get('/api/v1/jira/projects').expect(409);
    expect(bobProjects.body.type).toBe('jira-not-connected');

    await alice.delete('/api/v1/jira/connection').set('X-XSRF-TOKEN', aliceCsrf).expect(204);
    await alice.get('/api/v1/jira/connection').expect(200, { connected: false });
  });
});

// Shared by the findings and service-accounts blocks below.
const finding = {
  projectKey: 'KAN',
  title: 'Stale service account: svc-deploy-prod',
  severity: 'high',
  identityType: 'service_account',
  identityIdentifier: 'svc-deploy-prod',
  findingType: 'stale',
};
const searchPage = {
  issues: [
    {
      key: 'KAN-7',
      fields: {
        summary: finding.title,
        created: '2026-11-29T15:04:05.000+0200',
        labels: ['identityhub', 'severity-high'],
        status: { name: 'To Do', statusCategory: { key: 'new' } },
      },
    },
  ],
};

/** A fake Jira site; records the Authorization header of every call. */
function stubJiraSite() {
  const authorizations: string[] = [];
  let issues = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit) => {
      authorizations.push((init.headers as Record<string, string>)['Authorization']!);
      const path = new URL(input).pathname;
      if (path === '/rest/api/3/myself')
        return new Response(JSON.stringify({ accountId: 'a', displayName: 'A' }));
      if (path.endsWith('/issuetypes'))
        return new Response(
          JSON.stringify({ issueTypes: [{ id: '1', name: 'Task', subtask: false }] }),
        );
      if (path === '/rest/api/3/issue')
        return new Response(JSON.stringify({ id: String(++issues), key: `KAN-${issues}` }), {
          status: 201,
        });
      if (path === '/rest/api/3/search/jql') return new Response(JSON.stringify(searchPage));
      throw new Error(`unexpected Jira call ${path}`);
    }),
  );
  return authorizations;
}

/** Signs up, connects Jira with its own token, and returns the agent, its CSRF token and user id. */
async function connectedUser(t: TestApp, name: string) {
  const agent = request.agent(t.app.getHttpServer());
  const signUp = await agent
    .post('/api/v1/auth/signup')
    .send({ email: `${name}@identityhub.test`, password: 'demo-password-123' })
    .expect(201);
  const csrf = cookies(signUp)['XSRF-TOKEN']!.split(';')[0]!.split('=')[1]!;
  await agent
    .put('/api/v1/jira/connection')
    .set('X-XSRF-TOKEN', csrf)
    .send({ siteUrl: 'acme', email: `${name}@example.com`, apiToken: `${name}-token` })
    .expect(200);
  return { agent, csrf, userId: signUp.body.id as string };
}

function apiKeyFor(t: TestApp, tenantId: string): string {
  const key = `ihk_${randomBytes(32).toString('base64url')}`;
  const accountId = `sa-${tenantId}`;
  t.db
    .prepare(
      `INSERT INTO ServiceAccount (id, tenantId, name, scopes) VALUES (?, ?, 'ci', 'findings:create')`,
    )
    .run(accountId, tenantId);
  t.db
    .prepare(
      `INSERT INTO ApiKey (id, tenantId, serviceAccountId, prefix, keyHash) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      `key-${tenantId}`,
      tenantId,
      accountId,
      key.slice(0, 12),
      createHash('sha256').update(key).digest('hex'),
    );
  return key;
}

describe('HTTP API (findings)', () => {
  describe('creating and listing', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await bootApp();
    });

    afterAll(async () => {
      await t.close();
    });

    afterEach(() => vi.unstubAllGlobals());

    it('creates with an API key (201), replays the same Idempotency-Key (200), refuses another body (409)', async () => {
      stubJiraSite();
      const { userId } = await connectedUser(t, 'carla');
      const key = apiKeyFor(t, userId);
      const post = (body: object) =>
        request(t.app.getHttpServer())
          .post('/api/v1/findings')
          .set('Authorization', `Bearer ${key}`)
          .set('Idempotency-Key', 'scan-481-finding-7')
          .send(body);

      const created = await post(finding).expect(201);
      expect(created.body).toMatchObject({
        issueKey: 'KAN-1',
        issueUrl: 'https://acme.atlassian.net/browse/KAN-1',
        replayed: false,
        redactedSecrets: 0,
      });
      const replay = await post(finding).expect(200);
      expect(replay.body).toMatchObject({ issueKey: 'KAN-1', replayed: true });
      const conflict = await post({ ...finding, severity: 'low' }).expect(409);
      expect(conflict.body.type).toBe('idempotency-key-reused');
    });

    it('creates from a session only with the CSRF header, and rejects unknown fields', async () => {
      stubJiraSite();
      const { agent, csrf } = await connectedUser(t, 'dora');

      expect((await agent.post('/api/v1/findings').send(finding).expect(403)).body.type).toBe(
        'csrf-check-failed',
      );
      const smuggled = await agent
        .post('/api/v1/findings')
        .set('X-XSRF-TOKEN', csrf)
        .send({ ...finding, tenantId: 'x' })
        .expect(400);
      expect(smuggled.body.errors).toEqual([{ field: 'tenantId', message: 'Unknown field' }]);
      await agent.post('/api/v1/findings').set('X-XSRF-TOKEN', csrf).send(finding).expect(201);
    });

    it('keeps the list session-only: an API key gets 403', async () => {
      stubJiraSite();
      const { userId } = await connectedUser(t, 'erik');
      const key = apiKeyFor(t, userId);
      const response = await request(t.app.getHttpServer())
        .get('/api/v1/findings?projectKey=KAN')
        .set('Authorization', `Bearer ${key}`)
        .expect(403);
      expect(response.body.type).toBe('forbidden');
    });

    it('shows two users of the same project the same list, each read with their own Jira token', async () => {
      const authorizations = stubJiraSite();
      const fiona = await connectedUser(t, 'fiona');
      const gus = await connectedUser(t, 'gus');
      authorizations.length = 0;

      const fionaList = await fiona.agent.get('/api/v1/findings?projectKey=kan').expect(200);
      const gusList = await gus.agent.get('/api/v1/findings?projectKey=KAN').expect(200);

      expect(fionaList.body).toEqual(gusList.body);
      expect(fionaList.body.items[0]).toMatchObject({
        issueKey: 'KAN-7',
        severity: 'high',
        statusCategory: 'new',
      });
      const basic = (name: string) =>
        `Basic ${Buffer.from(`${name}@example.com:${name}-token`).toString('base64')}`;
      expect(authorizations).toEqual([basic('fiona'), basic('gus')]);
    });
  });

  describe('rate limiting', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await bootApp();
    });

    afterAll(async () => {
      await t.close();
    });

    afterEach(() => vi.unstubAllGlobals());

    it('allows 30 creates a minute per caller, then answers 429', async () => {
      stubJiraSite();
      const { userId } = await connectedUser(t, 'hana');
      const key = apiKeyFor(t, userId);
      const post = () =>
        request(t.app.getHttpServer())
          .post('/api/v1/findings')
          .set('Authorization', `Bearer ${key}`)
          .send(finding);

      for (let i = 0; i < 30; i++) {
        await post().expect(201);
      }
      const limited = await post().expect(429);
      expect(limited.body.type).toBe('rate-limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    });
  });
});

describe('HTTP API (service accounts)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await bootApp();
  });

  afterAll(async () => {
    await t.close();
  });

  afterEach(() => vi.unstubAllGlobals());

  const DAY_MS = 24 * 60 * 60 * 1000;
  // Prisma stores DateTime here as ISO text with "+00:00"; a number would compare wrongly in SQLite.
  const setKeyExpiry = (keyId: string, date: Date) =>
    t.db
      .prepare('UPDATE ApiKey SET expiresAt = ? WHERE id = ?')
      .run(date.toISOString().replace('Z', '+00:00'), keyId);

  const createFinding = (key: string) =>
    request(t.app.getHttpServer())
      .post('/api/v1/findings')
      .set('Authorization', `Bearer ${key}`)
      .send(finding);

  it('runs the whole key lifecycle: create, use, see lastUsedAt, revoke → 401', async () => {
    stubJiraSite();
    const { agent, csrf } = await connectedUser(t, 'ivy');

    const created = await agent
      .post('/api/v1/service-accounts')
      .set('X-XSRF-TOKEN', csrf)
      .send({ name: 'ci-pipeline' })
      .expect(201);
    expect(created.headers['cache-control']).toBe('no-store');
    const { serviceAccountId, plaintextKey, key } = created.body;
    expect(plaintextKey).toMatch(/^ihk_/);

    await createFinding(plaintextKey).expect(201);

    const listed = await agent.get('/api/v1/service-accounts').expect(200);
    expect(JSON.stringify(listed.body)).not.toContain(plaintextKey);
    expect(listed.body[0].keys[0]).toMatchObject({ id: key.id, prefix: plaintextKey.slice(0, 12) });
    expect(listed.body[0].keys[0].lastUsedAt).toBeDefined();

    await agent
      .delete(`/api/v1/service-accounts/${serviceAccountId}/keys/${key.id}`)
      .set('X-XSRF-TOKEN', csrf)
      .expect(204);
    expect((await createFinding(plaintextKey).expect(401)).body.type).toBe('invalid-api-key');
  });

  it('adds a rotation key with no-store, and rejects an expired key', async () => {
    stubJiraSite();
    const { agent, csrf } = await connectedUser(t, 'jack');
    const { serviceAccountId } = (
      await agent
        .post('/api/v1/service-accounts')
        .set('X-XSRF-TOKEN', csrf)
        .send({ name: 'ci', expiresInDays: 30 })
        .expect(201)
    ).body;

    const rotation = await agent
      .post(`/api/v1/service-accounts/${serviceAccountId}/keys`)
      .set('X-XSRF-TOKEN', csrf)
      .send({})
      .expect(201);
    expect(rotation.headers['cache-control']).toBe('no-store');

    setKeyExpiry(rotation.body.key.id, new Date(Date.now() - DAY_MS));
    expect((await createFinding(rotation.body.plaintextKey).expect(401)).body.type).toBe(
      'invalid-api-key',
    );
  });

  it('requires CSRF on create and revoke, and validates the body', async () => {
    stubJiraSite();
    const { agent, csrf } = await connectedUser(t, 'kim');

    expect(
      (await agent.post('/api/v1/service-accounts').send({ name: 'ci' }).expect(403)).body.type,
    ).toBe('csrf-check-failed');
    const { serviceAccountId } = (
      await agent
        .post('/api/v1/service-accounts')
        .set('X-XSRF-TOKEN', csrf)
        .send({ name: 'ci' })
        .expect(201)
    ).body;
    expect(
      (await agent.delete(`/api/v1/service-accounts/${serviceAccountId}`).expect(403)).body.type,
    ).toBe('csrf-check-failed');

    const invalid = await agent
      .post('/api/v1/service-accounts')
      .set('X-XSRF-TOKEN', csrf)
      .send({ name: '-bad', expiresInDays: 0 })
      .expect(400);
    expect(invalid.body.errors.map((e: { field: string }) => e.field).sort()).toEqual([
      'expiresInDays',
      'name',
    ]);
  });

  type Agent = Awaited<ReturnType<typeof connectedUser>>;
  const createAccount = async (user: Agent, name: string) =>
    (
      await user.agent
        .post('/api/v1/service-accounts')
        .set('X-XSRF-TOKEN', user.csrf)
        .send({ name })
        .expect(201)
    ).body as { serviceAccountId: string; plaintextKey: string; key: { id: string } };
  const addKey = (user: Agent, accountId: string) =>
    user.agent
      .post(`/api/v1/service-accounts/${accountId}/keys`)
      .set('X-XSRF-TOKEN', user.csrf)
      .send({});
  const keyCount = (accountId: string) =>
    (
      t.db
        .prepare('SELECT COUNT(*) AS n FROM ApiKey WHERE serviceAccountId = ?')
        .get(accountId) as { n: number }
    ).n;

  it('enforces the 2-active-key limit in the database, not counting expired keys (S4d)', async () => {
    stubJiraSite();
    const user = await connectedUser(t, 'nora');
    const { serviceAccountId } = await createAccount(user, 'ci');
    const second = (await addKey(user, serviceAccountId).expect(201)).body as {
      key: { id: string };
    };

    expect((await addKey(user, serviceAccountId).expect(409)).body.type).toBe('key-limit-reached');
    expect(keyCount(serviceAccountId)).toBe(2);

    // Still active tomorrow: the date comparison must keep counting it.
    setKeyExpiry(second.key.id, new Date(Date.now() + DAY_MS));
    expect((await addKey(user, serviceAccountId).expect(409)).body.type).toBe('key-limit-reached');

    setKeyExpiry(second.key.id, new Date(Date.now() - DAY_MS));
    await addKey(user, serviceAccountId).expect(201);
  });

  it('revokes every key of an account when the account is revoked', async () => {
    stubJiraSite();
    const user = await connectedUser(t, 'otto');
    const { serviceAccountId, plaintextKey } = await createAccount(user, 'ci');
    const second = (await addKey(user, serviceAccountId).expect(201)).body as {
      plaintextKey: string;
    };

    await user.agent
      .delete(`/api/v1/service-accounts/${serviceAccountId}`)
      .set('X-XSRF-TOKEN', user.csrf)
      .expect(204);
    for (const key of [plaintextKey, second.plaintextKey]) {
      expect((await createFinding(key).expect(401)).body.type).toBe('invalid-api-key');
    }
  });

  it('scopes the key routes to the owner: another user can neither add nor revoke keys', async () => {
    stubJiraSite();
    const owner = await connectedUser(t, 'pia');
    const other = await connectedUser(t, 'quinn');
    const { serviceAccountId, plaintextKey, key } = await createAccount(owner, 'ci');

    await addKey(other, serviceAccountId).expect(404);
    expect(keyCount(serviceAccountId)).toBe(1);
    await other.agent
      .delete(`/api/v1/service-accounts/${serviceAccountId}/keys/${key.id}`)
      .set('X-XSRF-TOKEN', other.csrf)
      .expect(404);
    await createFinding(plaintextKey).expect(201);
  });

  it('refuses the name of a revoked account with the S4h message', async () => {
    stubJiraSite();
    const user = await connectedUser(t, 'rosa');
    const { serviceAccountId } = await createAccount(user, 'ci');
    await user.agent
      .delete(`/api/v1/service-accounts/${serviceAccountId}`)
      .set('X-XSRF-TOKEN', user.csrf)
      .expect(204);

    const again = await user.agent
      .post('/api/v1/service-accounts')
      .set('X-XSRF-TOKEN', user.csrf)
      .send({ name: 'ci' })
      .expect(409);
    expect(again.body).toMatchObject({
      type: 'name-taken',
      title: 'You revoked a service account with this name earlier',
    });
  });

  it('keeps accounts per tenant: another user gets 404, and API keys cannot manage keys', async () => {
    stubJiraSite();
    const lena = await connectedUser(t, 'lena');
    const max = await connectedUser(t, 'max');
    const { serviceAccountId, plaintextKey } = (
      await lena.agent
        .post('/api/v1/service-accounts')
        .set('X-XSRF-TOKEN', lena.csrf)
        .send({ name: 'ci' })
        .expect(201)
    ).body;

    await max.agent
      .delete(`/api/v1/service-accounts/${serviceAccountId}`)
      .set('X-XSRF-TOKEN', max.csrf)
      .expect(404);
    await max.agent.get('/api/v1/service-accounts').expect(200, []);

    const asKey = await request(t.app.getHttpServer())
      .get('/api/v1/service-accounts')
      .set('Authorization', `Bearer ${plaintextKey}`)
      .expect(403);
    expect(asKey.body.type).toBe('forbidden');
    await lena.agent
      .delete(`/api/v1/service-accounts/${serviceAccountId}`)
      .set('X-XSRF-TOKEN', lena.csrf)
      .expect(204);
  });
});
