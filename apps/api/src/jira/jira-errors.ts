import type { FieldError } from '@identityhub/shared';
import { ProblemException } from '../common/problem.exception.js';
import { JiraError } from './jira-client.js';

export interface JiraErrorContext {
  projectKey?: string;
  sentFields?: string[];
}

/**
 * Translates a failed Jira call into a message the user can act on (TECH_SPEC §7.5). Anything
 * that isn't a JiraError is rethrown unchanged. Jira's own wording only ever goes into `errors[]`,
 * never into the title or detail (decision A9d).
 *
 * `sentFields` are the Jira field ids the request filled in (summary, description, labels,
 * issuetype, project). A 400 about any other field means the project requires it (P11).
 */
export function jiraProblem(error: unknown, context: JiraErrorContext = {}): ProblemException {
  if (!(error instanceof JiraError)) {
    throw error;
  }
  const problem = (
    status: number,
    type: string,
    title: string,
    detail?: string,
    errors?: FieldError[],
  ) =>
    new ProblemException(
      { type, title, status, detail, errors },
      { cause: error, retryAfterSeconds: status === 429 ? error.retryAfterSeconds : undefined },
    );
  const key = context.projectKey;

  if (error.kind === 'timeout') {
    return problem(504, 'jira-timeout', 'Jira took too long to answer', 'Try again in a moment.');
  }
  if (error.kind === 'invalid-response') {
    return problem(
      502,
      'jira-unavailable',
      'Jira returned an unexpected response',
      'Try again in a moment.',
    );
  }
  if (error.kind === 'network' || (error.status ?? 0) >= 500) {
    return problem(
      502,
      'jira-unavailable',
      "Couldn't reach Jira",
      'Jira is unavailable or returned an error. Try again in a moment.',
    );
  }

  switch (error.status) {
    case 400:
      return badRequest(error, context, problem);
    case 401:
      // Not 401: that would tell the SPA its own session ended (decision A9a).
      return problem(
        424,
        'jira-auth-failed',
        'Jira rejected your saved API token',
        'It may have been revoked or expired. Reconnect Jira in Settings.',
      );
    case 403:
      return key
        ? problem(
            403,
            'jira-forbidden',
            'Your Jira account is not allowed to do this',
            `Ask a Jira admin for access to project ${key}.`,
          )
        : problem(
            403,
            'jira-forbidden',
            "Your Jira account isn't allowed to do this",
            'Ask a Jira admin for access.',
          );
    case 404:
      return key
        ? projectNotFound(key, problem)
        : problem(404, 'jira-not-found', "Jira couldn't find what was requested");
    case 429:
      return problem(
        429,
        'jira-rate-limited',
        'Jira is rate-limiting requests',
        'Wait a little and try again.',
      );
    default:
      return problem(
        502,
        'jira-unavailable',
        'Jira returned an unexpected response',
        'Try again in a moment.',
      );
  }
}

/** 404 for a project key that doesn't exist or that the user can't create issues in (R5b). */
export function jiraProjectNotFound(projectKey: string): ProblemException {
  return projectNotFound(projectKey, (status, type, title, detail) =>
    ProblemException.of(status, type, title, detail),
  );
}

/** 422 for a project without a standard issue type (P11a). */
export function jiraNoIssueType(projectKey: string): ProblemException {
  return ProblemException.of(
    422,
    'jira-no-issue-type',
    `Project ${projectKey} has no issue type IdentityHub can use`,
    'IdentityHub creates a Task, or another standard type such as Bug or Story. Pick another project, or ask a Jira admin to add one.',
  );
}

/** Errors while connecting: here a 401/403/404 means the details the user typed are wrong. */
export function jiraConnectProblem(error: unknown, siteUrl: string): ProblemException {
  if (error instanceof JiraError && error.kind === 'http') {
    if (error.status === 401 || error.status === 403) {
      return new ProblemException(
        {
          type: 'jira-credentials-invalid',
          title: "Jira didn't accept this email and API token",
          status: 400,
          detail: 'Check the email of your Atlassian account and create a new API token if needed.',
        },
        { cause: error },
      );
    }
    if (error.status === 404) {
      // What *.atlassian.net answers for a site that doesn't exist.
      return new ProblemException(
        {
          type: 'jira-site-not-found',
          title: `No Jira site answered at ${siteUrl}`,
          status: 400,
          detail: 'Check the site URL.',
          errors: [{ field: 'siteUrl', message: 'No Jira Cloud site found at this address' }],
        },
        { cause: error },
      );
    }
  }
  return jiraProblem(error);
}

type ProblemFactory = (
  status: number,
  type: string,
  title: string,
  detail?: string,
  errors?: FieldError[],
) => ProblemException;

function projectNotFound(projectKey: string, problem: ProblemFactory): ProblemException {
  return problem(
    404,
    'jira-project-not-found',
    `Jira project ${projectKey} was not found`,
    "It doesn't exist, or your Jira account can't create issues in it.",
  );
}

function badRequest(
  error: JiraError,
  context: JiraErrorContext,
  problem: ProblemFactory,
): ProblemException {
  const fieldErrors: FieldError[] = Object.entries(error.body?.errors ?? {}).map(
    ([field, message]) => ({
      field,
      message,
    }),
  );
  if (error.body?.errors?.['labels'] && context.sentFields?.includes('labels')) {
    // Our labels are fixed and valid, so this means the create screen has no Labels field.
    const project = context.projectKey ? `Project ${context.projectKey}` : 'This project';
    return problem(
      422,
      'jira-labels-not-allowed',
      `${project} doesn't accept labels on new issues`,
      'IdentityHub needs labels to find its tickets. Ask a Jira admin to add the Labels field to the create screen.',
      [{ field: 'labels', message: error.body.errors['labels'] }],
    );
  }
  const required = fieldErrors.filter(
    (e) => context.sentFields && !context.sentFields.includes(e.field),
  );
  if (required.length > 0) {
    return problem(
      422,
      'jira-required-fields',
      "This Jira project requires fields IdentityHub doesn't fill",
      'Pick another project, or ask a Jira admin to make these fields optional.',
      required,
    );
  }
  const reasons: FieldError[] = [
    ...(error.body?.errorMessages ?? []).map((message) => ({ field: 'jira', message })),
    ...fieldErrors,
  ];
  return problem(
    400,
    'jira-rejected',
    'Jira rejected the request',
    reasons.length > 0
      ? 'Jira refused it for the reasons listed below. Fix them and try again, or pick another project.'
      : 'Fix the request and try again, or pick another project.',
    reasons.length > 0 ? reasons : undefined,
  );
}
