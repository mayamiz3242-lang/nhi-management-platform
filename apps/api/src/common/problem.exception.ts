import { HttpException } from '@nestjs/common';
import type { FieldError, ProblemDetails } from '@identityhub/shared';

export interface ProblemOptions {
  retryAfterSeconds?: number;
  cause?: unknown;
}

export class ProblemException extends HttpException {
  readonly retryAfterSeconds?: number;

  constructor(
    readonly problem: ProblemDetails,
    options: ProblemOptions = {},
  ) {
    super(problem, problem.status, { cause: options.cause });
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  static of(status: number, type: string, title: string, detail?: string, errors?: FieldError[]) {
    return new ProblemException({ type, title, status, detail, errors });
  }
}

export const Problems = {
  validation: (errors: FieldError[]) =>
    ProblemException.of(
      400,
      'validation-failed',
      'Some fields are invalid',
      'Fix the highlighted fields and try again.',
      errors,
    ),
  unauthenticated: (detail = 'Please log in to continue.') =>
    ProblemException.of(401, 'unauthenticated', 'Not signed in', detail),
  invalidApiKey: () =>
    ProblemException.of(
      401,
      'invalid-api-key',
      'Invalid API key',
      'The API key is missing, unknown, revoked or expired.',
    ),
  forbidden: (detail: string) => ProblemException.of(403, 'forbidden', 'Not allowed', detail),
  csrf: () =>
    ProblemException.of(
      403,
      'csrf-check-failed',
      'Security check failed',
      'Your session token did not match. Reload the page and try again.',
    ),
  notFound: (what: string) => ProblemException.of(404, 'not-found', `${what} not found`),
  conflict: (type: string, title: string, detail?: string) =>
    ProblemException.of(409, type, title, detail),
  jiraNotConnected: () =>
    ProblemException.of(
      409,
      'jira-not-connected',
      'Jira is not connected',
      'Connect your Jira workspace first.',
    ),
};
