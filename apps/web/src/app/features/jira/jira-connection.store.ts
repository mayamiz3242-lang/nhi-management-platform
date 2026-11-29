import { Injectable, computed, inject, signal } from '@angular/core';
import type { ConnectJiraRequest, JiraConnectionStatus } from '@identityhub/shared';
import { ApiClient } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { resetOnUserChange } from '../../core/user-scope';

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

@Injectable({ providedIn: 'root' })
export class JiraConnectionStore {
  private readonly api = inject(ApiClient);
  private readonly state = signal<{
    status: LoadStatus;
    connection: JiraConnectionStatus | null;
    error: AppError | null;
  }>({ status: 'idle', connection: null, error: null });

  readonly status = computed(() => this.state().status);
  readonly connection = computed(() => this.state().connection);
  readonly error = computed(() => this.state().error);
  readonly connected = computed(() => this.state().connection?.connected === true);
  // Set by the error interceptor when Jira rejects the stored token (424, decisions J3a, J3b).
  readonly needsReconnect = signal(false);

  constructor() {
    resetOnUserChange(() => this.reset());
  }

  async load(): Promise<void> {
    this.state.update((s) => ({ ...s, status: 'loading', error: null }));
    try {
      this.state.set({ status: 'ready', connection: await this.api.jiraConnection(), error: null });
    } catch (error) {
      this.state.update((s) => ({ ...s, status: 'error', error: AppError.from(error) }));
    }
  }

  /** Throws the AppError, so the form can show field errors. */
  async connect(request: ConnectJiraRequest): Promise<void> {
    const connection = await this.api.connectJira(request);
    this.state.set({ status: 'ready', connection, error: null });
    this.needsReconnect.set(false);
  }

  async disconnect(): Promise<void> {
    await this.api.disconnectJira();
    this.state.set({ status: 'ready', connection: { connected: false }, error: null });
    this.needsReconnect.set(false);
  }

  reset(): void {
    this.state.set({ status: 'idle', connection: null, error: null });
    this.needsReconnect.set(false);
  }
}
