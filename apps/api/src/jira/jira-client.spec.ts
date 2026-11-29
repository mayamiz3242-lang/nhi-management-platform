import { JiraClient, JiraError } from './jira-client.js';
import { ApiTokenCredentialProvider } from './jira-credential-provider.js';

const client = new JiraClient(
  new ApiTokenCredentialProvider('https://acme.atlassian.net', 'alice@example.com', 'token-123'),
);

function stubFetch(response: Response | Error) {
  const fetch = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, ...init });

async function jiraError(promise: Promise<unknown>): Promise<JiraError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof JiraError) return error;
    throw error;
  }
  throw new Error('expected a JiraError');
}

describe('JiraClient', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('calls the site with Basic auth, never following redirects', async () => {
    const fetch = stubFetch(json({ accountId: 'a-1', displayName: 'Alice' }));
    await expect(client.myself()).resolves.toEqual({ accountId: 'a-1', displayName: 'Alice' });

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://acme.atlassian.net/rest/api/3/myself');
    const expected = `Basic ${Buffer.from('alice@example.com:token-123').toString('base64')}`;
    expect((init.headers as Record<string, string>)['Authorization']).toBe(expected);
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('searches only projects the user can create issues in', async () => {
    const fetch = stubFetch(json({ values: [{ id: '1', key: 'NHI', name: 'NHI Findings' }] }));
    await expect(client.searchProjects('nhi')).resolves.toEqual([
      { id: '1', key: 'NHI', name: 'NHI Findings' },
    ]);
    const url = new URL((fetch.mock.calls[0] as unknown as [string])[0]);
    expect(url.pathname).toBe('/rest/api/3/project/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      action: 'create',
      orderBy: 'name',
      maxResults: '50',
      query: 'nhi',
    });
  });

  it('looks a typed key up among the projects the user can create issues in (R5b)', async () => {
    const fetch = stubFetch(json({ values: [{ id: '1', key: 'KAN', name: 'My Software Team' }] }));
    await expect(client.findCreatableProject('KAN')).resolves.toEqual({
      id: '1',
      key: 'KAN',
      name: 'My Software Team',
    });
    const url = new URL((fetch.mock.calls[0] as unknown as [string])[0]);
    expect(url.pathname).toBe('/rest/api/3/project/search');
    expect(url.searchParams.get('keys')).toBe('KAN');
    expect(url.searchParams.get('action')).toBe('create');
  });

  it('returns null when no creatable project has the key', async () => {
    stubFetch(json({ values: [] }));
    await expect(client.findCreatableProject('NOPE')).resolves.toBeNull();
  });

  it('turns a 2xx that is not JSON (a maintenance or proxy page) into invalid-response', async () => {
    stubFetch(new Response('<html>Down for maintenance</html>', { status: 200 }));
    const error = await jiraError(client.myself());
    expect(error.kind).toBe('invalid-response');
    expect(error.cause).toBeInstanceOf(SyntaxError);
  });

  it('turns a timeout while reading a 2xx body into a timeout', async () => {
    const response = new Response('{}', { status: 200 });
    vi.spyOn(response, 'json').mockRejectedValue(
      new DOMException('The operation timed out.', 'TimeoutError'),
    );
    stubFetch(response);
    expect((await jiraError(client.myself())).kind).toBe('timeout');
  });

  it('turns a non-2xx answer into an http JiraError with the body and Retry-After', async () => {
    stubFetch(
      json({ errorMessages: ['Slow down'] }, { status: 429, headers: { 'Retry-After': '30' } }),
    );
    const error = await jiraError(client.myself());
    expect(error).toMatchObject({ kind: 'http', status: 429, retryAfterSeconds: 30 });
    expect(error.body?.errorMessages).toEqual(['Slow down']);
  });

  it('copes with a non-JSON error body', async () => {
    stubFetch(new Response('<html>Bad gateway</html>', { status: 502 }));
    expect(await jiraError(client.myself())).toMatchObject({
      kind: 'http',
      status: 502,
      body: undefined,
    });
  });

  it('reports a network failure (including a refused redirect), keeping the cause', async () => {
    const cause = new TypeError('fetch failed');
    stubFetch(cause);
    const error = await jiraError(client.myself());
    expect(error.kind).toBe('network');
    expect(error.cause).toBe(cause);
  });

  it('reports a timeout', async () => {
    stubFetch(new DOMException('The operation timed out.', 'TimeoutError'));
    expect((await jiraError(client.myself())).kind).toBe('timeout');
  });
});
