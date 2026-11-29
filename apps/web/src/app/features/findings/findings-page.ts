import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  signal,
  untracked,
  type OnInit,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';
import type { CreatedFinding, FieldError } from '@identityhub/shared';
import type { AppError } from '../../core/app-error';
import { ErrorBanner } from '../../shared/ui/error-banner';
import { JiraConnectionStore } from '../jira/jira-connection.store';
import { FindingForm } from './finding-form';
import { ProjectPicker } from './project-picker';
import { ProjectStore } from './project.store';
import { RecentFindings } from './recent-findings';
import { RecentFindingsStore } from './recent-findings.store';

@Component({
  selector: 'ih-findings-page',
  imports: [
    RouterLink,
    MatButtonModule,
    MatProgressBarModule,
    ErrorBanner,
    ProjectPicker,
    FindingForm,
    RecentFindings,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './findings-page.html',
  styleUrl: './findings-page.scss',
})
export class FindingsPage implements OnInit {
  protected readonly jira = inject(JiraConnectionStore);
  protected readonly projects = inject(ProjectStore);
  private readonly recent = inject(RecentFindingsStore);
  private readonly snackBar = inject(MatSnackBar);

  protected readonly projectError = signal<{ error: AppError; reasons: FieldError[] } | null>(null);

  constructor() {
    // Whenever a project is selected (picked, or remembered from last time), load its list.
    effect(() => {
      const key = this.projects.selectedKey();
      if (this.jira.connected()) {
        // untracked: the effect must depend on the project only, not on the list state it changes.
        untracked(() => {
          this.projectError.set(null);
          this.recent.selectProject(key);
        });
      }
    });
  }

  ngOnInit(): void {
    void this.jira.load();
  }

  /**
   * P8: confirm with a link to the ticket, then reload page 1 including the new issue (R7a). A
   * replayed request (same Idempotency-Key, A4d) says the ticket already existed.
   */
  protected onCreated(created: CreatedFinding): void {
    const masked =
      created.redactedSecrets > 0
        ? ` · masked ${created.redactedSecrets} secret${created.redactedSecrets === 1 ? '' : 's'}`
        : '';
    const message = `${created.replayed ? 'Already created' : 'Created'} ${created.issueKey}${masked}`;
    this.snackBar
      .open(message, 'Open in Jira', { duration: 8000 })
      .onAction()
      .subscribe(() => window.open(created.issueUrl, '_blank', 'noopener,noreferrer'));
    void this.recent.reloadFirstPage(created.issueId);
  }
}
