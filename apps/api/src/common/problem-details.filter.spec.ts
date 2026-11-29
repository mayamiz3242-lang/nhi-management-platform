import { type ArgumentsHost, Logger } from '@nestjs/common';
import { JiraError } from '../jira/jira-client.js';
import { jiraProblem } from '../jira/jira-errors.js';
import { ProblemDetailsFilter } from './problem-details.filter.js';

function fakeHost() {
  const response = {
    headers: {} as Record<string, string>,
    statusCode: 0,
    body: undefined as unknown,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    type() {
      return this;
    },
    json(body: unknown) {
      this.body = body;
    },
  };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  return { host, response };
}

describe('ProblemDetailsFilter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs the root cause of a 5xx without quoting a response body', () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const body = new SyntaxError('Unexpected token \'<\', "<html>Maintenance…" is not valid JSON');
    const { host, response } = fakeHost();

    new ProblemDetailsFilter().catch(
      jiraProblem(new JiraError('invalid-response', { cause: body })),
      host,
    );

    expect(response.statusCode).toBe(502);
    const logged = String(error.mock.calls[0]?.[0]);
    expect(logged).toContain('caused by JiraError: Jira request failed (invalid-response)');
    expect(logged).toContain('caused by SyntaxError');
    expect(logged).not.toContain('<html>');
  });

  it('sets Retry-After from the problem', () => {
    const { host, response } = fakeHost();
    new ProblemDetailsFilter().catch(
      jiraProblem(new JiraError('http', { status: 429, retryAfterSeconds: 30 })),
      host,
    );
    expect(response.statusCode).toBe(429);
    expect(response.headers['Retry-After']).toBe('30');
  });
});
