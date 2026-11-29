export interface JiraCredentialProvider {
  readonly siteUrl: string;
  readonly apiBaseUrl: string;
  authorizationHeader(): Promise<string>;
}

export class ApiTokenCredentialProvider implements JiraCredentialProvider {
  readonly apiBaseUrl: string;

  constructor(
    readonly siteUrl: string,
    private readonly email: string,
    private readonly apiToken: string,
  ) {
    this.apiBaseUrl = siteUrl; // an OAuth 3LO provider would use https://api.atlassian.com/ex/jira/{cloudId}
  }

  authorizationHeader(): Promise<string> {
    const basic = Buffer.from(`${this.email}:${this.apiToken}`).toString('base64');
    return Promise.resolve(`Basic ${basic}`);
  }
}
