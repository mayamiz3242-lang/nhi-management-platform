import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { JiraProject } from '@identityhub/shared';
import type { AppError } from '../../core/app-error';
import { AuthStore } from '../../core/auth.store';
import { JiraConnectionStore } from '../jira/jira-connection.store';

interface RememberedProject extends JiraProject {
  siteUrl: string;
}

@Injectable({ providedIn: 'root' })
export class ProjectStore {
  private readonly auth = inject(AuthStore);
  private readonly jira = inject(JiraConnectionStore);
  private readonly selectedProject = signal<JiraProject | null>(null);
  private readonly siteUrl = computed(() => this.jira.connection()?.siteUrl ?? null);

  readonly selected = this.selectedProject.asReadonly();
  readonly selectedKey = computed(() => this.selectedProject()?.key ?? null);
  // Why the last project was dropped (deleted, access lost), shown next to the picker (P9a).
  readonly problem = signal<AppError | null>(null);

  constructor() {
    // Each user gets back their last project on the same Jira site (P9, P9a); another user, a
    // sign-out or a different site starts empty (T1a).
    effect(() => {
      const userId = this.auth.user()?.id;
      const siteUrl = this.siteUrl();
      untracked(() => {
        this.problem.set(null);
        this.selectedProject.set(userId && siteUrl ? readRemembered(userId, siteUrl) : null);
      });
    });
  }

  select(project: JiraProject): void {
    this.problem.set(null);
    this.selectedProject.set(project);
    const userId = this.auth.user()?.id;
    const siteUrl = this.siteUrl();
    if (userId && siteUrl) {
      write(userId, { ...project, siteUrl });
    }
  }

  /** The selected project can no longer be used: forget it and say why (decision P9a). */
  unavailable(error: AppError): void {
    this.problem.set(error);
    this.selectedProject.set(null);
    const userId = this.auth.user()?.id;
    if (userId) {
      write(userId, null);
    }
  }
}

const storageKey = (userId: string) => `identityhub:last-project:${userId}`;

// localStorage may be missing or throw (private mode, blocked storage); the app works without it.
function readRemembered(userId: string, siteUrl: string): JiraProject | null {
  try {
    const value = JSON.parse(
      localStorage.getItem(storageKey(userId)) ?? 'null',
    ) as Partial<RememberedProject> | null;
    if (
      value?.siteUrl !== siteUrl ||
      typeof value.key !== 'string' ||
      typeof value.name !== 'string'
    ) {
      return null;
    }
    return { key: value.key, name: value.name };
  } catch {
    return null;
  }
}

function write(userId: string, project: RememberedProject | null): void {
  try {
    if (project) {
      localStorage.setItem(storageKey(userId), JSON.stringify(project));
    } else {
      localStorage.removeItem(storageKey(userId));
    }
  } catch {
    // Not remembering the project is acceptable.
  }
}
