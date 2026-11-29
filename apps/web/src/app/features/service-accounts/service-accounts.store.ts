import { Injectable, computed, inject, signal } from '@angular/core';
import type { CreatedApiKey, ServiceAccount } from '@identityhub/shared';
import { ApiClient } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { resetOnUserChange } from '../../core/user-scope';
import { Clock } from '../../shared/clock';

type ListStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

interface State {
  status: ListStatus;
  accounts: ServiceAccount[];
  error: AppError | null;
}

const INITIAL: State = { status: 'idle', accounts: [], error: null };

@Injectable({ providedIn: 'root' })
export class ServiceAccountsStore {
  private readonly api = inject(ApiClient);
  private readonly clock = inject(Clock);
  private readonly state = signal<State>(INITIAL);
  private latestRequest = 0;

  readonly status = computed(() => this.state().status);
  readonly accounts = computed(() => this.state().accounts);
  readonly error = computed(() => this.state().error);

  constructor() {
    resetOnUserChange(() => {
      this.latestRequest++;
      this.state.set(INITIAL);
    });
  }

  async load(): Promise<void> {
    const request = ++this.latestRequest;
    this.state.update((s) => ({
      ...s,
      status: s.accounts.length ? s.status : 'loading',
      error: null,
    }));
    try {
      const accounts = await this.api.listServiceAccounts();
      if (request !== this.latestRequest) return;
      this.clock.advance();
      this.state.set({ status: accounts.length ? 'ready' : 'empty', accounts, error: null });
    } catch (error) {
      if (request !== this.latestRequest) return;
      // With accounts on screen a failed reload keeps them and shows a banner; only an empty page errors.
      this.state.update((s) => ({
        ...s,
        status: s.accounts.length ? 'ready' : 'error',
        error: AppError.from(error),
      }));
    }
  }

  /**
   * The returned plaintext key goes straight to the show-once dialog; the store never keeps it, so
   * it is gone once the dialog closes (decision U15, details S4). Throws the AppError for the form.
   */
  async create(name: string, expiresInDays: number): Promise<CreatedApiKey> {
    const created = await this.api.createServiceAccount({ name, expiresInDays });
    void this.load();
    return created;
  }

  async addKey(serviceAccountId: string, expiresInDays: number): Promise<CreatedApiKey> {
    const created = await this.api.addApiKey(serviceAccountId, expiresInDays);
    void this.load();
    return created;
  }

  async revokeKey(serviceAccountId: string, keyId: string): Promise<void> {
    await this.api.revokeApiKey(serviceAccountId, keyId);
    await this.load();
  }

  async revoke(serviceAccountId: string): Promise<void> {
    await this.api.revokeServiceAccount(serviceAccountId);
    await this.load();
  }
}
