import { JiraError, type JiraErrorBody } from './jira-client.js';
import {
  jiraConnectProblem,
  jiraNoIssueType,
  jiraProblem,
  jiraProjectNotFound,
} from './jira-errors.js';

const http = (status: number, body?: JiraErrorBody, retryAfterSeconds?: number) =>
  new JiraError('http', { status, body, retryAfterSeconds });

describe('jiraProblem (TECH_SPEC §7.5)', () => {
  it.each([
    ['401 (token revoked)', http(401), 424, 'jira-auth-failed'],
    ['403', http(403), 403, 'jira-forbidden'],
    ['404', http(404), 404, 'jira-not-found'],
    ['429', http(429), 429, 'jira-rate-limited'],
    ['500', http(500), 502, 'jira-unavailable'],
    ['503', http(503), 502, 'jira-unavailable'],
    ['an unexpected status', http(409), 502, 'jira-unavailable'],
    ['a network failure', new JiraError('network'), 502, 'jira-unavailable'],
    ['an unreadable 2xx body', new JiraError('invalid-response'), 502, 'jira-unavailable'],
    ['a timeout', new JiraError('timeout'), 504, 'jira-timeout'],
  ])('maps %s to %i %s', (_case, error, status, type) => {
    expect(jiraProblem(error).problem).toMatchObject({ status, type });
  });

  it('says Jira answered unexpectedly, not that it was unreachable, for an unreadable body', () => {
    expect(jiraProblem(new JiraError('invalid-response')).problem.title).toBe(
      'Jira returned an unexpected response',
    );
  });

  it('names the project in 404 and 403 when it knows the key', () => {
    expect(jiraProblem(http(404), { projectKey: 'NHI' }).problem).toMatchObject({
      type: 'jira-project-not-found',
      title: 'Jira project NHI was not found',
    });
    expect(jiraProblem(http(403), { projectKey: 'NHI' }).problem.detail).toContain('project NHI');
  });

  it('uses neutral wording in 404 and 403 when no key is known', () => {
    expect(jiraProblem(http(404)).problem.title).toBe("Jira couldn't find what was requested");
    const forbidden = jiraProblem(http(403)).problem;
    expect(forbidden.title).toBe("Your Jira account isn't allowed to do this");
    expect(`${forbidden.title} ${forbidden.detail}`).not.toContain('project');
  });

  it('builds the not-found problem for a typed key nobody can create issues in (R5b)', () => {
    expect(jiraProjectNotFound('KAN').problem).toMatchObject({
      status: 404,
      type: 'jira-project-not-found',
      title: 'Jira project KAN was not found',
      detail: "It doesn't exist, or your Jira account can't create issues in it.",
    });
  });

  it('explains a project without a usable issue type (422)', () => {
    expect(jiraNoIssueType('KAN').problem).toMatchObject({
      status: 422,
      type: 'jira-no-issue-type',
    });
  });

  it('forwards Retry-After on 429 only', () => {
    expect(jiraProblem(http(429, undefined, 30)).retryAfterSeconds).toBe(30);
    expect(jiraProblem(http(503, undefined, 30)).retryAfterSeconds).toBeUndefined();
  });

  it('keeps the Jira error as the cause, for the server log', () => {
    const error = new JiraError('network', { cause: new TypeError('fetch failed') });
    expect(jiraProblem(error).cause).toBe(error);
  });

  describe('400 answers (decision A9d)', () => {
    it('puts Jira’s messages only into errors[], never into the title or detail', () => {
      const error = http(400, {
        errorMessages: ['Summary is too long.'],
        errors: { summary: 'Team is required.' },
      });
      const problem = jiraProblem(error, { sentFields: ['summary'] }).problem;
      expect(problem).toMatchObject({
        status: 400,
        type: 'jira-rejected',
        title: 'Jira rejected the request',
      });
      expect(`${problem.title} ${problem.detail}`).not.toMatch(
        /Summary is too long|Team is required/,
      );
      expect(problem.errors).toEqual([
        { field: 'jira', message: 'Summary is too long.' },
        { field: 'summary', message: 'Team is required.' },
      ]);
    });

    it('returns our own title and detail without errors[] when Jira gives no reason', () => {
      const problem = jiraProblem(http(400), { sentFields: ['summary'] }).problem;
      expect(problem).toMatchObject({
        status: 400,
        type: 'jira-rejected',
        title: 'Jira rejected the request',
      });
      expect(problem.detail).toBeTruthy();
      expect(problem.errors).toBeUndefined();
    });

    it('reports fields we did not send as required fields (422)', () => {
      const error = http(400, { errors: { customfield_10010: 'Team is required.' } });
      const problem = jiraProblem(error, { sentFields: ['summary', 'description'] }).problem;
      expect(problem).toMatchObject({ status: 422, type: 'jira-required-fields' });
      expect(`${problem.title} ${problem.detail}`).not.toContain('Team is required');
      expect(problem.errors).toEqual([
        { field: 'customfield_10010', message: 'Team is required.' },
      ]);
    });

    it('explains a create screen without the Labels field (422)', () => {
      const error = http(400, {
        errors: {
          labels: "Field 'labels' cannot be set. It is not on the appropriate screen, or unknown.",
        },
      });
      const problem = jiraProblem(error, {
        projectKey: 'KAN',
        sentFields: ['summary', 'labels'],
      }).problem;
      expect(problem).toMatchObject({
        status: 422,
        type: 'jira-labels-not-allowed',
        title: "Project KAN doesn't accept labels on new issues",
      });
      expect(problem.detail).not.toContain('cannot be set');
      expect(problem.errors).toEqual([{ field: 'labels', message: error.body!.errors!['labels'] }]);
    });

    it('when Jira reports a sent field and an unsent one, answers 422 listing only the unsent one', () => {
      const error = http(400, {
        errors: { summary: 'Summary is too long.', customfield_10010: 'Team is required.' },
      });
      const problem = jiraProblem(error, { sentFields: ['summary'] }).problem;
      expect(problem).toMatchObject({ status: 422, type: 'jira-required-fields' });
      expect(problem.errors).toEqual([
        { field: 'customfield_10010', message: 'Team is required.' },
      ]);
    });
  });

  it('rethrows anything that is not a Jira error', () => {
    const bug = new TypeError('bug');
    expect(() => jiraProblem(bug)).toThrow(bug);
  });

  it('never answers 401, which would log the user out of IdentityHub', () => {
    for (const status of [400, 401, 403, 404, 429, 500]) {
      expect(jiraProblem(http(status)).getStatus()).not.toBe(401);
    }
  });
});

describe('jiraConnectProblem', () => {
  const site = 'https://acme.atlassian.net';

  it.each([401, 403])('treats %i from /myself as wrong credentials (400)', (status) => {
    expect(jiraConnectProblem(http(status), site).problem).toMatchObject({
      status: 400,
      type: 'jira-credentials-invalid',
    });
  });

  it('treats 404 as an unknown site, on the siteUrl field', () => {
    const problem = jiraConnectProblem(http(404), site).problem;
    expect(problem).toMatchObject({ status: 400, type: 'jira-site-not-found' });
    expect(problem.errors?.[0]?.field).toBe('siteUrl');
  });

  it('falls back to the general mapping for outages', () => {
    expect(jiraConnectProblem(new JiraError('network'), site).problem.type).toBe(
      'jira-unavailable',
    );
    expect(jiraConnectProblem(new JiraError('timeout'), site).problem.type).toBe('jira-timeout');
  });
});
