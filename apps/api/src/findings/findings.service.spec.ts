import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ProblemException, Problems } from '../common/problem.exception.js';
import type { AppConfig } from '../config/app-config.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { JiraClient } from '../jira/jira-client.js';
import type { JiraConnectionService } from '../jira/jira-connection.service.js';
import { ApiTokenCredentialProvider } from '../jira/jira-credential-provider.js';
import type { Principal } from '../tenancy/principal.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import type { FindingRecordRepository, NewFindingRecord } from './finding-record.repository.js';
import type { CreateFindingDto } from './findings.dto.js';
import { FindingsService } from './findings.service.js';

const SITE = 'https://acme.atlassian.net';

interface Row extends NewFindingRecord {
  id: string;
  status: string;
  issueKey?: string;
}

/** In-memory FindingRecord table for one tenant, with the (tenant, idempotencyKey) uniqueness. */
function fakeRecords(rows: Row[]) {
  return {
    findByIdempotencyKey: async (key: string) => rows.find((r) => r.idempotencyKey === key) ?? null,
    reserve: async (record: NewFindingRecord) => {
      if (record.idempotencyKey && rows.some((r) => r.idempotencyKey === record.idempotencyKey)) {
        return null;
      }
      const row = { ...record, id: `rec-${rows.length + 1}`, status: 'PENDING' };
      rows.push(row);
      return { id: row.id };
    },
    retryFailed: async (id: string) => {
      const row = rows.find((r) => r.id === id && r.status === 'FAILED');
      if (row) row.status = 'PENDING';
      return Boolean(row);
    },
    markCreated: async (id: string, issueKey: string) => {
      Object.assign(
        rows.find((r) => r.id === id)!,
        { status: 'CREATED', issueKey },
      );
    },
    markFailed: async (id: string) => {
      rows.find((r) => r.id === id)!.status = 'FAILED';
    },
  } as unknown as FindingRecordRepository;
}

type Route = (body: unknown) => Response;

/** Stubs fetch with one handler per "METHOD path" (query string ignored); records every call. */
function stubJira(routes: Record<string, Route>) {
  const calls: { route: string; url: URL; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      const route = `${init.method} ${url.pathname}`;
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ route, url, body });
      const handler = routes[route];
      if (!handler) throw new Error(`unexpected Jira call ${route}`);
      return handler(body);
    }),
  );
  return calls;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ISSUE_TYPES = '/rest/api/3/issue/createmeta/KAN/issuetypes';
const okJira = (types = [{ id: '10001', name: 'Task', subtask: false, hierarchyLevel: 0 }]) => ({
  [`GET ${ISSUE_TYPES}`]: () => json({ issueTypes: types }),
  'POST /rest/api/3/issue': () => json({ id: '1', key: 'KAN-7' }, 201),
});

const finding: CreateFindingDto = {
  projectKey: 'KAN',
  title: 'Leaked key AKIAIOSFODNN7EXAMPLE',
  severity: 'critical',
  identityType: 'access_key',
  identityIdentifier: 'AKIAIOSFODNN7EXAMPLE',
  findingType: 'leaked',
  platform: 'aws',
  description: 'Found in a public repo.',
};

const alice: Principal = {
  kind: 'user',
  tenantId: 'user-1',
  userId: 'user-1',
  email: 'alice@identityhub.test',
  sessionId: 's',
};

async function problem(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemException) return error.problem;
    throw error;
  }
  throw new Error('expected a ProblemException');
}

describe('FindingsService', () => {
  const crypto = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);
  let rows: Row[];
  let principal: Principal;
  let connected: boolean;
  let service: FindingsService;

  beforeEach(() => {
    rows = [];
    principal = alice;
    connected = true;
    const jira = {
      client: async () => {
        if (!connected) throw Problems.jiraNotConnected();
        return new JiraClient(new ApiTokenCredentialProvider(SITE, 'alice@example.com', 't'));
      },
    } as unknown as JiraConnectionService;
    const tenant = { principal: () => principal } as TenantContext;
    service = new FindingsService(jira, fakeRecords(rows), tenant, crypto);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('create', () => {
    it('creates the issue with redacted text, labels, the Task type and an ADF description', async () => {
      const calls = stubJira(okJira());
      const created = await service.create(finding);

      expect(created).toEqual({
        issueKey: 'KAN-7',
        issueId: '1',
        issueUrl: `${SITE}/browse/KAN-7`,
        projectKey: 'KAN',
        replayed: false,
        redactedSecrets: 2,
      });
      const fields = (
        calls.find((c) => c.route === 'POST /rest/api/3/issue')!.body as {
          fields: Record<string, unknown>;
        }
      ).fields;
      expect(fields).toMatchObject({
        project: { key: 'KAN' },
        issuetype: { id: '10001' },
        summary: 'Leaked key AKIA…MPLE',
        labels: ['identityhub', 'severity-critical'],
      });
      const description = JSON.stringify(fields['description']);
      expect(description).toContain('alice@identityhub.test');
      expect(description).not.toContain('AKIAIOSFODNN7EXAMPLE');
      expect(rows[0]).toMatchObject({
        status: 'CREATED',
        issueKey: 'KAN-7',
        source: 'user',
        actorId: 'user-1',
        siteUrl: SITE,
      });
    });

    it('names the service account as the reporter for API calls', async () => {
      principal = {
        kind: 'service_account',
        tenantId: 'user-1',
        serviceAccountId: 'sa-1',
        serviceAccountName: 'ci-pipeline',
        apiKeyId: 'k',
        scopes: ['findings:create'],
      };
      const calls = stubJira(okJira());
      await service.create(finding);

      const body = JSON.stringify(calls.find((c) => c.route === 'POST /rest/api/3/issue')!.body);
      expect(body).toContain('service account \\"ci-pipeline\\"');
      expect(rows[0]).toMatchObject({ source: 'service_account', actorId: 'sa-1' });
    });

    it('falls back to the first standard type when there is no Task, skipping Epics and sub-tasks (P11a)', async () => {
      const calls = stubJira(
        okJira([
          { id: '1', name: 'Epic', subtask: false, hierarchyLevel: 1 },
          { id: '2', name: 'Sub-task', subtask: true, hierarchyLevel: -1 },
          { id: '3', name: 'Bug', subtask: false, hierarchyLevel: 0 },
          { id: '4', name: 'Story', subtask: false, hierarchyLevel: 0 },
        ]),
      );
      await service.create(finding);
      const fields = (calls.at(-1)!.body as { fields: { issuetype: unknown } }).fields;
      expect(fields.issuetype).toEqual({ id: '3' });
    });

    it('finds Task on a localized site through untranslatedName (P11b)', async () => {
      const calls = stubJira(
        okJira([
          { id: '3', name: 'Bogue', untranslatedName: 'Bug', subtask: false, hierarchyLevel: 0 },
          { id: '4', name: 'Tâche', untranslatedName: 'Task', subtask: false, hierarchyLevel: 0 },
        ]),
      );
      await service.create(finding);
      expect((calls.at(-1)!.body as { fields: { issuetype: unknown } }).fields.issuetype).toEqual({
        id: '4',
      });
    });

    it('never picks an Epic when Jira does not report hierarchy levels (P11b)', async () => {
      const calls = stubJira(
        okJira([
          { id: '1', name: 'Epic', subtask: false },
          { id: '2', name: 'Bug', subtask: false },
        ]),
      );
      await service.create(finding);
      expect((calls.at(-1)!.body as { fields: { issuetype: unknown } }).fields.issuetype).toEqual({
        id: '2',
      });
    });

    it('prefers Task even when it is not the first standard type', async () => {
      const calls = stubJira(
        okJira([
          { id: '3', name: 'Bug', subtask: false, hierarchyLevel: 0 },
          { id: '4', name: 'Task', subtask: false, hierarchyLevel: 0 },
        ]),
      );
      await service.create(finding);
      const fields = (calls.at(-1)!.body as { fields: { issuetype: unknown } }).fields;
      expect(fields.issuetype).toEqual({ id: '4' });
    });

    it('answers 422 for a project with only Epics and sub-tasks, without creating anything', async () => {
      const calls = stubJira(
        okJira([
          { id: '1', name: 'Epic', subtask: false, hierarchyLevel: 1 },
          { id: '2', name: 'Sub-task', subtask: true, hierarchyLevel: -1 },
        ]),
      );
      expect(await problem(service.create(finding))).toMatchObject({
        status: 422,
        type: 'jira-no-issue-type',
      });
      expect(rows[0]!.status).toBe('FAILED');
    });

    it('answers 422 when the project requires a field we do not fill', async () => {
      stubJira({
        ...okJira(),
        'POST /rest/api/3/issue': () =>
          json({ errors: { customfield_10010: 'Team is required.' } }, 400),
      });
      expect(await problem(service.create(finding))).toMatchObject({
        status: 422,
        type: 'jira-required-fields',
      });
    });

    it('answers 422 when the create screen has no Labels field', async () => {
      stubJira({
        ...okJira(),
        'POST /rest/api/3/issue': () =>
          json({ errors: { labels: "Field 'labels' cannot be set." } }, 400),
      });
      expect(await problem(service.create(finding))).toMatchObject({
        status: 422,
        type: 'jira-labels-not-allowed',
      });
    });

    it('answers 409 without writing a record when Jira is not connected', async () => {
      connected = false;
      expect(await problem(service.create(finding))).toMatchObject({
        status: 409,
        type: 'jira-not-connected',
      });
      expect(rows).toHaveLength(0);
    });

    describe('with an Idempotency-Key (A4a)', () => {
      it('replays a created finding without calling Jira again', async () => {
        stubJira(okJira());
        await service.create(finding, 'run-481');
        const calls = stubJira({});

        expect(await service.create(finding, 'run-481')).toEqual({
          issueKey: 'KAN-7',
          issueUrl: `${SITE}/browse/KAN-7`,
          projectKey: 'KAN',
          replayed: true,
          redactedSecrets: 2,
        });
        expect(calls).toHaveLength(0);
      });

      it('rejects the same key with a different body', async () => {
        stubJira(okJira());
        await service.create(finding, 'run-481');
        expect(
          await problem(service.create({ ...finding, severity: 'low' }, 'run-481')),
        ).toMatchObject({
          status: 409,
          type: 'idempotency-key-reused',
        });
      });

      it('treats a different secret in the same place as the same finding: replay (A4c)', async () => {
        stubJira(okJira());
        await service.create(finding, 'run-481');
        const otherSecret = 'AKIAI44QH8DHBEXAMPLE';
        const sameButOtherKey = {
          ...finding,
          title: `Leaked key ${otherSecret}`,
          identityIdentifier: otherSecret,
        };

        const replay = await service.create(sameButOtherKey, 'run-481');
        expect(replay).toMatchObject({ issueKey: 'KAN-7', replayed: true });
      });

      it('answers 409 while the first request is still pending', async () => {
        stubJira(okJira());
        await service.create(finding, 'run-481');
        rows[0]!.status = 'PENDING';
        expect(await problem(service.create(finding, 'run-481'))).toMatchObject({
          status: 409,
          type: 'idempotency-in-progress',
        });
      });

      it('retries a FAILED attempt with the same key', async () => {
        stubJira({ ...okJira(), 'POST /rest/api/3/issue': () => json({}, 503) });
        await problem(service.create(finding, 'run-481'));
        expect(rows[0]!.status).toBe('FAILED');

        stubJira(okJira());
        expect((await service.create(finding, 'run-481')).issueKey).toBe('KAN-7');
        expect(rows).toHaveLength(1);
        expect(rows[0]!.status).toBe('CREATED');
      });

      it('OI2 limitation: after a timeout on createIssue, a retry with the same key creates the issue again', async () => {
        const calls = stubJira({
          ...okJira(),
          'POST /rest/api/3/issue': () => {
            throw new DOMException('The operation timed out.', 'TimeoutError');
          },
        });
        expect(await problem(service.create(finding, 'run-481'))).toMatchObject({ status: 504 });
        expect(rows[0]!.status).toBe('FAILED');
        expect(calls.filter((c) => c.route === 'POST /rest/api/3/issue')).toHaveLength(1);

        // Jira may have created KAN-7 before the timeout; nothing checks, so a second issue is created.
        const retryCalls = stubJira(okJira());
        await service.create(finding, 'run-481');
        expect(retryCalls.filter((c) => c.route === 'POST /rest/api/3/issue')).toHaveLength(1);
      });

      it('answers 409 when a concurrent request reserved the key between lookup and insert', async () => {
        stubJira(okJira());
        rows.push({ ...rowFor('run-481'), id: 'other' });
        const records = { ...fakeRecords(rows), findByIdempotencyKey: async () => null };
        const racing = new FindingsService(
          connectedJira(),
          records as unknown as FindingRecordRepository,
          { principal: () => alice } as TenantContext,
          crypto,
        );

        expect(await problem(racing.create(finding, 'run-481'))).toMatchObject({
          status: 409,
          type: 'idempotency-in-progress',
        });
      });
    });

    describe('when an audit write fails', () => {
      const withRecords = (
        overrides: Partial<Record<'markCreated' | 'markFailed', () => Promise<void>>>,
      ) =>
        new FindingsService(
          connectedJira(),
          { ...fakeRecords(rows), ...overrides } as unknown as FindingRecordRepository,
          { principal: () => alice } as TenantContext,
          crypto,
        );

      it('still answers with the created issue if marking it CREATED fails', async () => {
        stubJira(okJira());
        const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        const failing = withRecords({
          markCreated: async () => Promise.reject(new Error('disk full')),
        });

        expect(await failing.create(finding)).toMatchObject({ issueKey: 'KAN-7', replayed: false });
        expect(String(warn.mock.calls[0]?.[0])).toBe(
          'Finding record rec-1 could not be marked CREATED for KAN-7',
        );
      });

      it('keeps the original Jira error if marking the record FAILED fails', async () => {
        stubJira({ ...okJira(), 'POST /rest/api/3/issue': () => json({}, 403) });
        const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        const failing = withRecords({
          markFailed: async () => Promise.reject(new Error('disk full')),
        });

        expect(await problem(failing.create(finding))).toMatchObject({
          status: 403,
          type: 'jira-forbidden',
        });
        expect(String(warn.mock.calls[0]?.[0])).toContain('rec-1 could not be marked FAILED');
      });
    });
  });

  describe('list', () => {
    const issue = (key: string, labels: string[], category = 'new') => ({
      key,
      fields: {
        summary: `Finding ${key}`,
        created: '2026-11-29T15:04:05.000+0200',
        labels,
        status: { name: 'To Do', statusCategory: { key: category } },
      },
    });

    it('queries by project and app label with the caller’s credentials, and maps each ticket', async () => {
      const calls = stubJira({
        'POST /rest/api/3/search/jql': () =>
          json({
            issues: [
              issue('KAN-2', ['identityhub', 'severity-high'], 'indeterminate'),
              issue('KAN-1', ['identityhub'], 'weird'),
            ],
            nextPageToken: 'page-2',
          }),
      });
      const page = await service.list({ projectKey: 'KAN', pageToken: 'page-1' });

      expect(calls[0]!.body).toEqual({
        jql: 'project = "KAN" AND labels = "identityhub" ORDER BY created DESC',
        maxResults: 10,
        fields: ['summary', 'created', 'status', 'labels'],
        nextPageToken: 'page-1',
      });
      expect(page).toEqual({
        items: [
          {
            issueKey: 'KAN-2',
            title: 'Finding KAN-2',
            severity: 'high',
            status: 'To Do',
            statusCategory: 'indeterminate',
            createdAt: '2026-11-29T13:04:05.000Z',
            url: `${SITE}/browse/KAN-2`,
          },
          expect.objectContaining({
            issueKey: 'KAN-1',
            severity: undefined,
            statusCategory: 'unknown',
          }),
        ],
        nextPageToken: 'page-2',
      });
    });

    it('sorts oldest first on request', async () => {
      const calls = stubJira({ 'POST /rest/api/3/search/jql': () => json({ issues: [] }) });
      await service.list({ projectKey: 'KAN', order: 'asc' });
      expect((calls[0]!.body as { jql: string }).jql).toMatch(/ORDER BY created ASC$/);
    });

    it('maps Jira errors with the project key', async () => {
      stubJira({ 'POST /rest/api/3/search/jql': () => json({}, 403) });
      expect((await problem(service.list({ projectKey: 'KAN' }))).detail).toContain('project KAN');
    });

    it('answers 404 for a Jira 400 on the first page: the project is unknown (A9f)', async () => {
      stubJira({ 'POST /rest/api/3/search/jql': () => json({ errorMessages: ['anything'] }, 400) });
      expect(await problem(service.list({ projectKey: 'NOPE' }))).toMatchObject({
        status: 404,
        type: 'jira-project-not-found',
        title: 'Jira project NOPE was not found',
      });
    });

    it('keeps a Jira 400 on a later page as jira-rejected (e.g. an expired page token)', async () => {
      stubJira({
        'POST /rest/api/3/search/jql': () => json({ errorMessages: ['Bad token'] }, 400),
      });
      expect(await problem(service.list({ projectKey: 'KAN', pageToken: 'stale' }))).toMatchObject({
        status: 400,
        type: 'jira-rejected',
      });
    });

    it('keeps a Jira 400 on page 1 with reconcile as jira-rejected: the id may be the cause', async () => {
      stubJira({ 'POST /rest/api/3/search/jql': () => json({ errorMessages: ['Bad id'] }, 400) });
      expect(await problem(service.list({ projectKey: 'KAN', reconcile: '10042' }))).toMatchObject({
        status: 400,
        type: 'jira-rejected',
      });
    });

    it('passes the page token to Jira and the next one back', async () => {
      const calls = stubJira({
        'POST /rest/api/3/search/jql': () => json({ issues: [], nextPageToken: 'page-3' }),
      });
      const page = await service.list({ projectKey: 'KAN', pageToken: 'page-2' });
      expect((calls[0]!.body as { nextPageToken: string }).nextPageToken).toBe('page-2');
      expect(page.nextPageToken).toBe('page-3');
    });

    it('asks Jira to include a just-created issue when reconcile is given (R7a)', async () => {
      const calls = stubJira({ 'POST /rest/api/3/search/jql': () => json({ issues: [] }) });
      await service.list({ projectKey: 'KAN', reconcile: '10042' });
      expect((calls[0]!.body as { reconcileIssues: number[] }).reconcileIssues).toEqual([10042]);

      const plain = stubJira({ 'POST /rest/api/3/search/jql': () => json({ issues: [] }) });
      await service.list({ projectKey: 'KAN' });
      expect(plain[0]!.body).not.toHaveProperty('reconcileIssues');
    });

    it('passes an unparseable created value through unchanged', async () => {
      const odd = issue('KAN-9', ['identityhub']);
      odd.fields.created = 'not a date';
      stubJira({ 'POST /rest/api/3/search/jql': () => json({ issues: [odd] }) });
      expect((await service.list({ projectKey: 'KAN' })).items[0]!.createdAt).toBe('not a date');
    });
  });
});

function connectedJira(): JiraConnectionService {
  return {
    client: async () =>
      new JiraClient(new ApiTokenCredentialProvider(SITE, 'alice@example.com', 't')),
  } as unknown as JiraConnectionService;
}

function rowFor(idempotencyKey: string): Row {
  return {
    id: '',
    status: 'PENDING',
    idempotencyKey,
    requestHash: 'h',
    source: 'user',
    actorId: 'user-1',
    siteUrl: SITE,
    projectKey: 'KAN',
  };
}
