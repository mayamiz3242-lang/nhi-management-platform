import type { JiraCredentialProvider } from './jira-credential-provider.js';

const TIMEOUT_MS = 10_000;

export type JiraErrorKind = 'http' | 'network' | 'timeout' | 'invalid-response';

export interface JiraErrorBody {
  errorMessages?: string[];
  errors?: Record<string, string>;
}

export interface JiraErrorDetails {
  status?: number;
  body?: JiraErrorBody;
  retryAfterSeconds?: number;
  cause?: unknown;
}

export class JiraError extends Error {
  override readonly name = 'JiraError';
  readonly status?: number;
  readonly body?: JiraErrorBody;
  readonly retryAfterSeconds?: number;

  constructor(
    readonly kind: JiraErrorKind,
    details: JiraErrorDetails = {},
  ) {
    super(kind === 'http' ? `Jira answered ${details.status}` : `Jira request failed (${kind})`, {
      cause: details.cause,
    });
    this.status = details.status;
    this.body = details.body;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}

export interface JiraMyself {
  accountId: string;
  displayName: string;
}

export interface JiraProjectDto {
  id: string;
  key: string;
  name: string;
}

export interface JiraIssueTypeDto {
  id: string;
  name: string;
  untranslatedName?: string;
  subtask: boolean;
  hierarchyLevel?: number;
}

export interface JiraSearchIssue {
  key: string;
  fields: {
    summary: string;
    created: string;
    labels?: string[];
    status?: { name: string; statusCategory?: { key: string } };
  };
}

export interface JiraSearchPage {
  issues: JiraSearchIssue[];
  nextPageToken?: string;
}

export class JiraClient {
  constructor(private readonly credentials: JiraCredentialProvider) {}

  get siteUrl(): string {
    return this.credentials.siteUrl;
  }

  myself(): Promise<JiraMyself> {
    return this.request('GET', '/rest/api/3/myself');
  }

  /** Up to 50 projects the user can create issues in, matching `query` by name or key. */
  searchProjects(query: string): Promise<JiraProjectDto[]> {
    return this.projectSearch(query ? { query } : {});
  }

  /** The project with this key, or null if it doesn't exist or the user can't create issues in it (R5b). */
  async findCreatableProject(key: string): Promise<JiraProjectDto | null> {
    const [project] = await this.projectSearch({ keys: key });
    return project ?? null;
  }

  async createIssueTypes(projectKey: string): Promise<JiraIssueTypeDto[]> {
    const page = await this.request<{
      issueTypes?: JiraIssueTypeDto[];
      values?: JiraIssueTypeDto[];
    }>(
      'GET',
      `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes?maxResults=50`,
    );
    return page.issueTypes ?? page.values ?? []; // Jira has returned both shapes over time
  }

  createIssue(fields: Record<string, unknown>): Promise<{ id: string; key: string }> {
    return this.request('POST', '/rest/api/3/issue', { fields });
  }

  /** Enhanced JQL search: token-based paging, no total count (the old /search is deprecated). */
  searchIssues(
    jql: string,
    maxResults: number,
    fields: string[],
    nextPageToken?: string,
    reconcileIssues?: number[],
  ): Promise<JiraSearchPage> {
    return this.request('POST', '/rest/api/3/search/jql', {
      jql,
      maxResults,
      fields,
      nextPageToken,
      reconcileIssues,
    });
  }

  private async projectSearch(filter: Record<string, string>): Promise<JiraProjectDto[]> {
    const params = new URLSearchParams({
      action: 'create',
      orderBy: 'name',
      maxResults: '50',
      ...filter,
    });
    const page = await this.request<{ values: JiraProjectDto[] }>(
      'GET',
      `/rest/api/3/project/search?${params}`,
    );
    return page.values;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.credentials.apiBaseUrl}${path}`, {
        method,
        headers: {
          Authorization: await this.credentials.authorizationHeader(),
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error', // never follow a redirect away from the validated Jira host
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new JiraError(isTimeout(error) ? 'timeout' : 'network', { cause: error });
    }

    if (!response.ok) {
      const retryAfter = Number(response.headers.get('retry-after'));
      throw new JiraError('http', {
        status: response.status,
        body: (await response.json().catch(() => undefined)) as JiraErrorBody | undefined,
        retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      });
    }

    // The timeout also covers reading the body, and a 2xx can still be an HTML page (maintenance, proxy).
    try {
      return (await response.json()) as T;
    } catch (error) {
      throw new JiraError(isTimeout(error) ? 'timeout' : 'invalid-response', { cause: error });
    }
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError';
}
