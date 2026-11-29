/** Validation limits enforced identically by the form and the API (decision U2). */
export const LIMITS = {
  /** Jira's hard limit for an issue summary. */
  titleMax: 255,
  identifierMax: 200,
  descriptionMax: 10_000,
  emailMax: 254,
  passwordMin: 12,
  passwordMax: 128,
  serviceAccountNameMax: 80,
  activeKeysPerAccount: 2,
  keyExpiryDefaultDays: 90,
  keyExpiryMaxDays: 365,
  idempotencyKeyMax: 128,
  jiraTokenMax: 512,
  siteUrlMax: 200,
  projectQueryMax: 100,
  pageTokenMax: 2048,
  /** Rows per page in the recent tickets view (decision P3). */
  recentPageSize: 10,
} as const;

/**
 * Jira project keys: an uppercase letter followed by uppercase letters, digits
 * or underscores. Checked before a key is ever placed in JQL.
 */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,9}$/;

export const SERVICE_ACCOUNT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/;

/** A Jira issue id as accepted by `reconcile` on the list (decision R7a). */
export const ISSUE_ID_PATTERN = /^\d{1,15}$/;

/** No line breaks: Jira rejects a summary that contains one (decision U2a). */
export const SINGLE_LINE_PATTERN = /^[^\r\n]*$/;

/** Only Jira Cloud sites are accepted (decision P10; prevents SSRF). */
export const JIRA_SITE_PATTERN = /^https:\/\/[a-z0-9][a-z0-9-]{0,61}\.atlassian\.net$/;

/** Label put on every issue the app creates; the recent list queries by it (decision A4). */
export const APP_LABEL = 'identityhub';
