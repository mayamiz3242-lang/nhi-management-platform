import { Injectable, Logger } from '@nestjs/common';
import {
  PROJECT_KEY_PATTERN,
  type JiraConnectionStatus,
  type JiraProject,
} from '@identityhub/shared';
import { ProblemException, Problems } from '../common/problem.exception.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { JiraClient, type JiraProjectDto } from './jira-client.js';
import { JiraConnectionRepository } from './jira-connection.repository.js';
import { ApiTokenCredentialProvider } from './jira-credential-provider.js';
import { jiraConnectProblem, jiraProblem, jiraProjectNotFound } from './jira-errors.js';
import { normalizeJiraSite } from './jira-site.js';
import type { ConnectJiraDto } from './jira.dto.js';

@Injectable()
export class JiraConnectionService {
  private readonly logger = new Logger(JiraConnectionService.name);

  constructor(
    private readonly connections: JiraConnectionRepository,
    private readonly crypto: CryptoService,
  ) {}

  async status(): Promise<JiraConnectionStatus> {
    const connection = await this.connections.find();
    if (!connection) {
      return { connected: false };
    }
    return {
      connected: true,
      siteUrl: connection.siteUrl,
      email: connection.email,
      jiraDisplayName: connection.jiraDisplayName,
      lastVerifiedAt: connection.lastVerifiedAt.toISOString(),
    };
  }

  /** Verifies the credentials with Jira before storing them; the token is stored encrypted (S3). */
  async connect(dto: ConnectJiraDto): Promise<JiraConnectionStatus> {
    const siteUrl = normalizeJiraSite(dto.siteUrl);
    if (!siteUrl) {
      throw Problems.validation([
        { field: 'siteUrl', message: 'Enter a Jira Cloud site, e.g. acme.atlassian.net' },
      ]);
    }
    const email = dto.email.trim();
    // A pasted token often ends with a space or newline, which Jira would reject as wrong credentials.
    const apiToken = dto.apiToken.trim();
    const client = new JiraClient(new ApiTokenCredentialProvider(siteUrl, email, apiToken));
    const myself = await client.myself().catch((error: unknown) => {
      throw jiraConnectProblem(error, siteUrl);
    });

    await this.connections.save({
      siteUrl,
      email,
      tokenCiphertext: this.crypto.encrypt(apiToken),
      jiraAccountId: myself.accountId,
      jiraDisplayName: myself.displayName,
    });
    return this.status();
  }

  disconnect(): Promise<void> {
    return this.connections.delete();
  }

  /** A Jira client for the current tenant's own credentials, built fresh for this call (decision T2.1). */
  async client(): Promise<JiraClient> {
    const connection = await this.connections.find();
    if (!connection) {
      throw Problems.jiraNotConnected();
    }
    let token: string;
    try {
      token = this.crypto.decrypt(connection.tokenCiphertext);
    } catch {
      // ENCRYPTION_KEY changed since the token was stored; the connection is kept (decision J3b).
      this.logger.warn(
        'A stored Jira token could not be decrypted; its user has to reconnect Jira',
      );
      throw ProblemException.of(
        424,
        'jira-auth-failed',
        "Your saved Jira token can't be used any more",
        'Reconnect Jira in Settings.',
      );
    }
    return new JiraClient(
      new ApiTokenCredentialProvider(connection.siteUrl, connection.email, token),
    );
  }

  async searchProjects(query = ''): Promise<JiraProject[]> {
    const client = await this.client();
    const projects = await client.searchProjects(query.trim()).catch((error: unknown) => {
      throw jiraProblem(error);
    });
    return projects.map(toProject);
  }

  /**
   * Checks a typed project key: it must be a project the user can create issues in (R5b).
   * Keys are matched case-insensitively, like in Jira.
   */
  async getProject(rawKey: string): Promise<JiraProject> {
    const key = rawKey.trim().toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) {
      throw Problems.validation([
        { field: 'projectKey', message: 'Project keys are letters and digits, e.g. NHI' },
      ]);
    }
    const client = await this.client();
    const project = await client.findCreatableProject(key).catch((error: unknown) => {
      throw jiraProblem(error, { projectKey: key });
    });
    if (!project) {
      throw jiraProjectNotFound(key);
    }
    return toProject(project);
  }
}

function toProject(project: JiraProjectDto): JiraProject {
  return { key: project.key, name: project.name };
}
