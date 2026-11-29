import type {
  Environment,
  FindingSource,
  FindingType,
  IdentityType,
  Platform,
  Severity,
} from './enums.js';

// ---------- Errors (RFC 9457 Problem Details, decision A9) ----------

export interface FieldError {
  field: string;
  message: string;
}

export interface ProblemDetails {
  /** Stable machine-readable error code, e.g. `jira-not-connected`. */
  type: string;
  title: string;
  status: number;
  detail?: string;
  errors?: FieldError[];
}

// ---------- Auth ----------

export interface CredentialsRequest {
  email: string;
  password: string;
}

export interface CurrentUser {
  id: string;
  email: string;
}

// ---------- Jira connection ----------

export interface ConnectJiraRequest {
  siteUrl: string;
  email: string;
  apiToken: string;
}

export interface JiraConnectionStatus {
  connected: boolean;
  siteUrl?: string;
  email?: string;
  jiraDisplayName?: string;
  lastVerifiedAt?: string;
}

export interface JiraProject {
  key: string;
  name: string;
}

// ---------- Findings ----------

export interface CreateFindingRequest {
  projectKey: string;
  title: string;
  severity: Severity;
  identityType: IdentityType;
  identityIdentifier: string;
  findingType: FindingType;
  platform?: Platform;
  environment?: Environment;
  description?: string;
}

export interface CreatedFinding {
  issueKey: string;
  /** Jira's numeric issue id; pass it as `reconcile` when reloading the list right after a create (R7a). Absent on replays. */
  issueId?: string;
  issueUrl: string;
  projectKey: string;
  /** True when this response replays an earlier request with the same Idempotency-Key. */
  replayed: boolean;
  /** How many secrets were masked before the finding was sent to Jira (decision S5a). */
  redactedSecrets: number;
}

export interface FindingTicket {
  issueKey: string;
  title: string;
  /** Parsed from the `severity-<level>` label; undefined if the label was removed in Jira. */
  severity?: Severity;
  status: string;
  /** Jira's status category, used for the status pill colour. */
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
  createdAt: string;
  url: string;
}

export interface FindingTicketPage {
  items: FindingTicket[];
  /** Pass back as `pageToken` to get the next page; absent on the last page. */
  nextPageToken?: string;
}

export type SortOrder = 'desc' | 'asc';

// ---------- Service accounts & API keys (decision S4) ----------

export interface ApiKeySummary {
  id: string;
  /** Non-secret prefix shown in the UI so a key can be recognised, e.g. `ihk_3f9a1c`. */
  prefix: string;
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export interface ServiceAccount {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  keys: ApiKeySummary[];
}

export interface CreateServiceAccountRequest {
  name: string;
  /** Days until the first key expires: 1–365, default 90 (decision S4e). */
  expiresInDays?: number;
}

/** Returned exactly once, when a key is created. The plaintext key is never stored. */
export interface CreatedApiKey {
  serviceAccountId: string;
  key: ApiKeySummary;
  plaintextKey: string;
}

export type { FindingSource };
