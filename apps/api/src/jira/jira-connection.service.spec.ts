import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ProblemException } from '../common/problem.exception.js';
import type { AppConfig } from '../config/app-config.js';
import { CryptoService } from '../crypto/crypto.service.js';
import type { JiraConnectionData, JiraConnectionRepository } from './jira-connection.repository.js';
import { JiraConnectionService } from './jira-connection.service.js';

type Stored = JiraConnectionData & { lastVerifiedAt: Date };

/** In-memory stand-in for one tenant's connection row. */
function fakeRepository() {
  const state: { row: Stored | null } = { row: null };
  const repository = {
    find: async () => state.row,
    save: async (data: JiraConnectionData) => (state.row = { ...data, lastVerifiedAt: new Date() }),
    delete: async () => void (state.row = null),
  } as unknown as JiraConnectionRepository;
  return { repository, state };
}

function stubFetch(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function problem(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemException) return error.problem;
    throw error;
  }
  throw new Error('expected a ProblemException');
}

describe('JiraConnectionService', () => {
  const crypto = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);
  const credentials = {
    siteUrl: 'acme',
    email: ' alice@example.com ',
    apiToken: 'atlassian-token-123',
  };
  let state: { row: Stored | null };
  let repository: JiraConnectionRepository;
  let service: JiraConnectionService;

  beforeEach(() => {
    const fake = fakeRepository();
    state = fake.state;
    repository = fake.repository;
    service = new JiraConnectionService(repository, crypto);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reports "not connected" without calling Jira', async () => {
    const fetch = stubFetch(200, {});
    expect(await service.status()).toEqual({ connected: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('verifies the credentials, stores the token encrypted and never returns it', async () => {
    const fetch = stubFetch(200, { accountId: 'acc-1', displayName: 'Alice A.' });
    const status = await service.connect(credentials);

    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe(
      'https://acme.atlassian.net/rest/api/3/myself',
    );
    expect(status).toMatchObject({
      connected: true,
      siteUrl: 'https://acme.atlassian.net',
      email: 'alice@example.com',
      jiraDisplayName: 'Alice A.',
    });
    expect(JSON.stringify(status)).not.toContain(credentials.apiToken);
    expect(state.row!.tokenCiphertext).not.toContain(credentials.apiToken);
    expect(crypto.decrypt(state.row!.tokenCiphertext)).toBe(credentials.apiToken);
  });

  it('rejects a site that is not Jira Cloud before making any request', async () => {
    const fetch = stubFetch(200, {});
    const result = await problem(service.connect({ ...credentials, siteUrl: 'http://10.0.0.1' }));
    expect(result).toMatchObject({ status: 400, type: 'validation-failed' });
    expect(result.errors?.[0]?.field).toBe('siteUrl');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not store credentials Jira rejects', async () => {
    stubFetch(401, { errorMessages: ['Unauthorized'] });
    expect(await problem(service.connect(credentials))).toMatchObject({
      status: 400,
      type: 'jira-credentials-invalid',
    });
    expect(state.row).toBeNull();
  });

  it('refuses Jira calls when no connection exists', async () => {
    expect(await problem(service.client())).toMatchObject({
      status: 409,
      type: 'jira-not-connected',
    });
  });

  it('builds the client from the stored, decrypted token', async () => {
    stubFetch(200, { accountId: 'acc-1', displayName: 'Alice' });
    await service.connect(credentials);
    const fetch = stubFetch(200, { values: [{ id: '1', key: 'NHI', name: 'NHI Findings' }] });

    expect(await service.searchProjects(' nhi ')).toEqual([{ key: 'NHI', name: 'NHI Findings' }]);
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    const expected = `Basic ${Buffer.from(`alice@example.com:${credentials.apiToken}`).toString('base64')}`;
    expect((init.headers as Record<string, string>)['Authorization']).toBe(expected);
  });

  it('trims a pasted token before checking and storing it', async () => {
    const fetch = stubFetch(200, { accountId: 'acc-1', displayName: 'Alice' });
    await service.connect({ ...credentials, apiToken: `${credentials.apiToken}\n ` });

    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    const expected = `Basic ${Buffer.from(`alice@example.com:${credentials.apiToken}`).toString('base64')}`;
    expect((init.headers as Record<string, string>)['Authorization']).toBe(expected);
    expect(crypto.decrypt(state.row!.tokenCiphertext)).toBe(credentials.apiToken);
  });

  it('answers 424 when the stored token can no longer be decrypted, keeping the connection (J3b)', async () => {
    stubFetch(200, { accountId: 'acc-1', displayName: 'Alice' });
    await service.connect(credentials);
    const otherKey = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);
    const afterKeyChange = new JiraConnectionService(repository, otherKey);
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const result = await problem(afterKeyChange.client());
    expect(result).toMatchObject({ status: 424, type: 'jira-auth-failed' });
    expect(result.detail).toContain('Reconnect Jira');
    expect(state.row).not.toBeNull();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(state.row!.tokenCiphertext);
    expect(logged).not.toContain(credentials.apiToken);
  });

  it('accepts a typed key only if the user can create issues in that project (R5b)', async () => {
    stubFetch(200, { accountId: 'acc-1', displayName: 'Alice' });
    await service.connect(credentials);
    const fetch = stubFetch(200, { values: [{ id: '1', key: 'NHI', name: 'NHI Findings' }] });

    expect(await service.getProject('nhi')).toEqual({ key: 'NHI', name: 'NHI Findings' });
    const url = new URL((fetch.mock.calls[0] as unknown as [string])[0]);
    expect(url.searchParams.get('keys')).toBe('NHI');
    expect(url.searchParams.get('action')).toBe('create');

    stubFetch(200, { values: [] });
    expect(await problem(service.getProject('VIEWONLY'))).toMatchObject({
      status: 404,
      type: 'jira-project-not-found',
      title: 'Jira project VIEWONLY was not found',
    });
  });

  it('rejects a malformed project key without calling Jira', async () => {
    stubFetch(200, { accountId: 'acc-1', displayName: 'Alice' });
    await service.connect(credentials);
    const fetch = stubFetch(200, { values: [] });

    const result = await problem(service.getProject('NHI" OR project = X'));
    expect(result).toMatchObject({ status: 400, type: 'validation-failed' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('maps a revoked token on later calls to 424, keeping the connection (decision J3a)', async () => {
    stubFetch(200, { accountId: 'acc-1', displayName: 'Alice' });
    await service.connect(credentials);
    stubFetch(401, {});

    expect(await problem(service.searchProjects())).toMatchObject({
      status: 424,
      type: 'jira-auth-failed',
    });
    expect((await service.status()).connected).toBe(true);
  });

  it('disconnects by deleting the stored credentials', async () => {
    stubFetch(200, { accountId: 'acc-1', displayName: 'Alice' });
    await service.connect(credentials);
    await service.disconnect();
    expect(state.row).toBeNull();
    expect(await service.status()).toEqual({ connected: false });
  });
});
