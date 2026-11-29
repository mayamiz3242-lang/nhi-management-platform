import { Injectable, computed, inject, signal } from '@angular/core';
import type { CredentialsRequest, CurrentUser } from '@identityhub/shared';
import { ApiClient } from './api-client';

export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous';

@Injectable({ providedIn: 'root' })
export class AuthStore {
  private readonly api = inject(ApiClient);
  private readonly state = signal<{ status: AuthStatus; user: CurrentUser | null }>({
    status: 'unknown',
    user: null,
  });

  readonly status = computed(() => this.state().status);
  readonly user = computed(() => this.state().user);

  /** Runs once at startup; `me` also restores a lost CSRF cookie (decision S1c). */
  async load(): Promise<void> {
    try {
      this.signedIn(await this.api.me());
    } catch {
      this.sessionEnded();
    }
  }

  async login(credentials: CredentialsRequest): Promise<void> {
    this.signedIn(await this.api.login(credentials));
  }

  async signUp(credentials: CredentialsRequest): Promise<void> {
    this.signedIn(await this.api.signUp(credentials));
  }

  /**
   * Always ends the session here, even if the server can't be reached (decision S1e). Returns
   * whether the server confirmed; if not, its session lives on until it expires.
   */
  async logout(): Promise<boolean> {
    let confirmed = true;
    try {
      await this.api.logout();
    } catch {
      confirmed = false;
    }
    this.sessionEnded();
    return confirmed;
  }

  sessionEnded(): void {
    this.state.set({ status: 'anonymous', user: null });
  }

  private signedIn(user: CurrentUser): void {
    this.state.set({ status: 'authenticated', user });
  }
}
