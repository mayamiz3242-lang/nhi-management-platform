import { Injectable, Logger } from '@nestjs/common';
import {
  APP_LABEL,
  LIMITS,
  SEVERITIES,
  type CreatedFinding,
  type FindingSource,
  type FindingTicket,
  type FindingTicketPage,
  type Severity,
} from '@identityhub/shared';
import { ProblemException, Problems } from '../common/problem.exception.js';
import { CryptoService } from '../crypto/crypto.service.js';
import {
  JiraError,
  type JiraClient,
  type JiraIssueTypeDto,
  type JiraSearchIssue,
} from '../jira/jira-client.js';
import { JiraConnectionService } from '../jira/jira-connection.service.js';
import { jiraNoIssueType, jiraProblem, jiraProjectNotFound } from '../jira/jira-errors.js';
import type { Principal } from '../tenancy/principal.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { buildDescription, type FindingContent } from './adf-builder.js';
import { FindingRecordRepository } from './finding-record.repository.js';
import type { CreateFindingDto, ListFindingsDto } from './findings.dto.js';
import { redactSecrets } from './secret-redactor.js';

const SENT_FIELDS = ['project', 'issuetype', 'summary', 'description', 'labels'];
const SEARCH_FIELDS = ['summary', 'created', 'status', 'labels'];
const HASHED_FIELDS = [
  'projectKey',
  'title',
  'severity',
  'identityType',
  'identityIdentifier',
  'findingType',
  'platform',
  'environment',
  'description',
] as const satisfies readonly (keyof CreateFindingDto)[];

@Injectable()
export class FindingsService {
  private readonly logger = new Logger(FindingsService.name);

  constructor(
    private readonly jira: JiraConnectionService,
    private readonly records: FindingRecordRepository,
    private readonly tenant: TenantContext,
    private readonly crypto: CryptoService,
  ) {}

  /** The create flow of TECH_SPEC §8.2: redaction (S5), idempotency (A4a), audit record (A4). */
  async create(dto: CreateFindingDto, idempotencyKey?: string): Promise<CreatedFinding> {
    const { content, redactedSecrets } = redact(dto);
    // From the redacted content, so no value derived from a raw secret is stored (decision A4c).
    const hashed = { ...content, projectKey: dto.projectKey };
    const requestHash = this.crypto.sha256(
      JSON.stringify(HASHED_FIELDS.map((field) => hashed[field] ?? null)),
    );

    const existing = idempotencyKey
      ? await this.records.findByIdempotencyKey(idempotencyKey)
      : null;
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw Problems.conflict(
          'idempotency-key-reused',
          'This Idempotency-Key was already used for a different finding',
          'Use a new key for a new finding.',
        );
      }
      if (existing.status === 'CREATED' && existing.issueKey) {
        return {
          issueKey: existing.issueKey,
          issueUrl: `${existing.siteUrl}/browse/${existing.issueKey}`,
          projectKey: existing.projectKey,
          replayed: true,
          redactedSecrets,
        };
      }
    }

    const client = await this.jira.client();
    const recordId = await this.reserveRecord(
      existing,
      dto.projectKey,
      client.siteUrl,
      requestHash,
      idempotencyKey,
    );
    let issue: { id: string; key: string };
    try {
      const issueType = await this.pickIssueType(client, dto.projectKey);
      issue = await client.createIssue({
        project: { key: dto.projectKey },
        issuetype: { id: issueType },
        summary: content.title,
        description: buildDescription(
          content,
          sourceOf(this.tenant.principal()),
          reporterOf(this.tenant.principal()),
        ),
        labels: [APP_LABEL, `severity-${dto.severity}`],
      });
    } catch (error) {
      await this.markFailed(recordId);
      throw error instanceof ProblemException
        ? error
        : jiraProblem(error, { projectKey: dto.projectKey, sentFields: SENT_FIELDS });
    }

    // The ticket exists now: a failed audit write must not turn into an error that invites a retry.
    await this.records.markCreated(recordId, issue.key).catch(() => {
      this.logger.warn(`Finding record ${recordId} could not be marked CREATED for ${issue.key}`);
    });
    return {
      issueKey: issue.key,
      issueId: issue.id,
      issueUrl: `${client.siteUrl}/browse/${issue.key}`,
      projectKey: dto.projectKey,
      replayed: false,
      redactedSecrets,
    };
  }

  /** One page of the app's tickets in a project, read with the caller's own Jira credentials (P6, §7.4). */
  async list(dto: ListFindingsDto): Promise<FindingTicketPage> {
    const client = await this.jira.client();
    // The key matched PROJECT_KEY_PATTERN in the DTO, so it is safe inside JQL quotes.
    const jql = `project = "${dto.projectKey}" AND labels = "${APP_LABEL}" ORDER BY created ${(dto.order ?? 'desc').toUpperCase()}`;
    const page = await client
      // Jira's search can lag behind a create; reconcileIssues makes it include that issue (R7a).
      .searchIssues(
        jql,
        LIMITS.recentPageSize,
        SEARCH_FIELDS,
        dto.pageToken,
        dto.reconcile ? [Number(dto.reconcile)] : undefined,
      )
      .catch((error: unknown) => {
        // Our JQL and a checked key leave one cause for a 400 on a plain page 1: an unknown project (A9f).
        const unknownProject =
          !dto.pageToken && !dto.reconcile && error instanceof JiraError && error.status === 400;
        throw unknownProject
          ? jiraProjectNotFound(dto.projectKey)
          : jiraProblem(error, { projectKey: dto.projectKey });
      });
    return {
      items: page.issues.map((issue) => toTicket(issue, client.siteUrl)),
      nextPageToken: page.nextPageToken,
    };
  }

  /** Never lets an audit write hide the Jira error that is being reported. */
  private async markFailed(recordId: string): Promise<void> {
    await this.records.markFailed(recordId).catch((error: unknown) => {
      const reason = error instanceof Error ? error.name : 'unknown error';
      this.logger.warn(`Finding record ${recordId} could not be marked FAILED (${reason})`);
    });
  }

  /** The record id to use: a FAILED record with the same key is retried, otherwise a new PENDING one. */
  private async reserveRecord(
    existing: { id: string; status: string } | null,
    projectKey: string,
    siteUrl: string,
    requestHash: string,
    idempotencyKey?: string,
  ): Promise<string> {
    const inProgress = () =>
      Problems.conflict(
        'idempotency-in-progress',
        'A request with this Idempotency-Key is still being processed',
        'Wait a moment and retry with the same key.',
      );
    if (existing) {
      if (existing.status !== 'FAILED' || !(await this.records.retryFailed(existing.id, siteUrl))) {
        throw inProgress();
      }
      return existing.id;
    }
    const principal = this.tenant.principal();
    const record = await this.records.reserve({
      source: sourceOf(principal),
      actorId: principal.kind === 'user' ? principal.userId : principal.serviceAccountId,
      siteUrl,
      projectKey,
      idempotencyKey,
      requestHash,
    });
    if (!record) {
      throw inProgress();
    }
    return record.id;
  }

  /**
   * `Task` if the project offers it, otherwise its first standard type (`hierarchyLevel` 0),
   * never an Epic (1) or a subtask (−1) (decisions P11a, P11b).
   */
  private async pickIssueType(client: JiraClient, projectKey: string): Promise<string> {
    const standard = (await client.createIssueTypes(projectKey)).filter((type) =>
      type.hierarchyLevel === undefined
        ? !type.subtask && englishName(type) !== 'epic' // types that don't report their level
        : type.hierarchyLevel === 0,
    );
    const chosen = standard.find((type) => englishName(type) === 'task') ?? standard[0];
    if (!chosen) {
      throw jiraNoIssueType(projectKey);
    }
    return chosen.id;
  }
}

function redact(dto: CreateFindingDto): { content: FindingContent; redactedSecrets: number } {
  const title = redactSecrets(dto.title);
  const identifier = redactSecrets(dto.identityIdentifier);
  const description = dto.description === undefined ? undefined : redactSecrets(dto.description);
  return {
    content: {
      title: title.text,
      severity: dto.severity,
      identityType: dto.identityType,
      identityIdentifier: identifier.text,
      findingType: dto.findingType,
      platform: dto.platform,
      environment: dto.environment,
      description: description?.text,
    },
    redactedSecrets: title.count + identifier.count + (description?.count ?? 0),
  };
}

/** On localized sites `name` is translated; `untranslatedName` keeps the English one. */
function englishName(type: JiraIssueTypeDto): string {
  return (type.untranslatedName ?? type.name).toLowerCase();
}

function sourceOf(principal: Principal): FindingSource {
  return principal.kind === 'user' ? 'user' : 'service_account';
}

function reporterOf(principal: Principal): string {
  return principal.kind === 'user'
    ? principal.email
    : `service account "${principal.serviceAccountName}"`;
}

function toTicket(issue: JiraSearchIssue, siteUrl: string): FindingTicket {
  const severity = issue.fields.labels
    ?.find((label) => label.startsWith('severity-'))
    ?.slice('severity-'.length);
  const category = issue.fields.status?.statusCategory?.key;
  return {
    issueKey: issue.key,
    title: issue.fields.summary,
    severity: SEVERITIES.includes(severity as Severity) ? (severity as Severity) : undefined,
    status: issue.fields.status?.name ?? 'Unknown',
    statusCategory:
      category === 'new' || category === 'indeterminate' || category === 'done'
        ? category
        : 'unknown',
    createdAt: toIsoDate(issue.fields.created),
    url: `${siteUrl}/browse/${issue.key}`,
  };
}

/** Jira writes offsets without a colon (`+0200`); return a plain ISO string for the client. */
function toIsoDate(value: string): string {
  const date = new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}
