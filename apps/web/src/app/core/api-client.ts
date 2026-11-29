import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  ConnectJiraRequest,
  CreatedApiKey,
  CreateServiceAccountRequest,
  ServiceAccount,
  CreatedFinding,
  CreateFindingRequest,
  CredentialsRequest,
  CurrentUser,
  FindingTicketPage,
  JiraConnectionStatus,
  JiraProject,
  SortOrder,
} from '@identityhub/shared';
import { firstValueFrom } from 'rxjs';

const API = '/api/v1';

export interface ListFindingsQuery {
  projectKey: string;
  pageToken?: string;
  order?: SortOrder;
  reconcile?: string;
}

@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);

  me(): Promise<CurrentUser> {
    return firstValueFrom(this.http.get<CurrentUser>(`${API}/auth/me`));
  }

  login(body: CredentialsRequest): Promise<CurrentUser> {
    return firstValueFrom(this.http.post<CurrentUser>(`${API}/auth/login`, body));
  }

  signUp(body: CredentialsRequest): Promise<CurrentUser> {
    return firstValueFrom(this.http.post<CurrentUser>(`${API}/auth/signup`, body));
  }

  logout(): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${API}/auth/logout`, {}));
  }

  jiraConnection(): Promise<JiraConnectionStatus> {
    return firstValueFrom(this.http.get<JiraConnectionStatus>(`${API}/jira/connection`));
  }

  connectJira(body: ConnectJiraRequest): Promise<JiraConnectionStatus> {
    return firstValueFrom(this.http.put<JiraConnectionStatus>(`${API}/jira/connection`, body));
  }

  disconnectJira(): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/jira/connection`));
  }

  searchProjects(query: string): Promise<JiraProject[]> {
    const params = new HttpParams({ fromObject: query ? { query } : {} });
    return firstValueFrom(this.http.get<JiraProject[]>(`${API}/jira/projects`, { params }));
  }

  getProject(key: string): Promise<JiraProject> {
    return firstValueFrom(
      this.http.get<JiraProject>(`${API}/jira/projects/${encodeURIComponent(key)}`),
    );
  }

  createFinding(body: CreateFindingRequest, idempotencyKey: string): Promise<CreatedFinding> {
    return firstValueFrom(
      this.http.post<CreatedFinding>(`${API}/findings`, body, {
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    );
  }

  listServiceAccounts(): Promise<ServiceAccount[]> {
    return firstValueFrom(this.http.get<ServiceAccount[]>(`${API}/service-accounts`));
  }

  createServiceAccount(body: CreateServiceAccountRequest): Promise<CreatedApiKey> {
    return firstValueFrom(this.http.post<CreatedApiKey>(`${API}/service-accounts`, body));
  }

  addApiKey(serviceAccountId: string, expiresInDays: number): Promise<CreatedApiKey> {
    return firstValueFrom(
      this.http.post<CreatedApiKey>(
        `${API}/service-accounts/${encodeURIComponent(serviceAccountId)}/keys`,
        {
          expiresInDays,
        },
      ),
    );
  }

  revokeApiKey(serviceAccountId: string, keyId: string): Promise<void> {
    return firstValueFrom(
      this.http.delete<void>(
        `${API}/service-accounts/${encodeURIComponent(serviceAccountId)}/keys/${encodeURIComponent(keyId)}`,
      ),
    );
  }

  revokeServiceAccount(serviceAccountId: string): Promise<void> {
    return firstValueFrom(
      this.http.delete<void>(`${API}/service-accounts/${encodeURIComponent(serviceAccountId)}`),
    );
  }

  listFindings(query: ListFindingsQuery): Promise<FindingTicketPage> {
    const params = new HttpParams({
      fromObject: Object.fromEntries(
        Object.entries(query).filter(([, value]) => value !== undefined),
      ),
    });
    return firstValueFrom(this.http.get<FindingTicketPage>(`${API}/findings`, { params }));
  }
}
