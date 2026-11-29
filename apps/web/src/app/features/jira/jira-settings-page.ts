import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { type FieldError, LIMITS } from '@identityhub/shared';
import { firstValueFrom } from 'rxjs';
import { AppError } from '../../core/app-error';
import { applyServerErrors, fieldError } from '../../shared/forms';
import { ConfirmDialog, type ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { ErrorBanner } from '../../shared/ui/error-banner';
import { RelativeTimePipe } from '../../shared/ui/relative-time.pipe';
import { JiraConnectionStore } from './jira-connection.store';
import { Clock } from '../../shared/clock';

@Component({
  selector: 'ih-jira-settings-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    ErrorBanner,
    RelativeTimePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './jira-settings-page.html',
  styleUrl: './jira-settings-page.scss',
})
export class JiraSettingsPage implements OnInit {
  protected readonly store = inject(JiraConnectionStore);
  protected readonly clock = inject(Clock);
  private readonly dialog = inject(MatDialog);

  protected readonly editing = signal(false);
  protected readonly submitting = signal(false);
  protected readonly disconnecting = signal(false);
  protected readonly actionError = signal<AppError | null>(null);
  protected readonly reasons = signal<FieldError[]>([]);

  protected readonly form = inject(NonNullableFormBuilder).group({
    siteUrl: ['', [Validators.required, Validators.maxLength(LIMITS.siteUrlMax)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(LIMITS.emailMax)]],
    apiToken: ['', [Validators.required, Validators.maxLength(LIMITS.jiraTokenMax)]],
  });

  protected readonly fieldError = fieldError;

  ngOnInit(): void {
    void this.store.load();
  }

  protected startEditing(): void {
    const connection = this.store.connection();
    this.form.reset({
      siteUrl: connection?.siteUrl ?? '',
      email: connection?.email ?? '',
      apiToken: '',
    });
    this.actionError.set(null);
    this.editing.set(true);
  }

  protected async connect(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.actionError.set(null);
    try {
      await this.store.connect(this.form.getRawValue());
      this.form.reset();
      this.editing.set(false);
    } catch (error) {
      const appError = AppError.from(error);
      this.reasons.set(applyServerErrors(this.form, appError));
      this.actionError.set(appError);
    } finally {
      this.submitting.set(false);
    }
  }

  protected async disconnect(): Promise<void> {
    const data: ConfirmDialogData = {
      title: 'Disconnect Jira?',
      message:
        'IdentityHub deletes your stored API token. You can no longer report or list findings, and your service accounts stop working until you connect again.',
      confirm: 'Disconnect',
    };
    const confirmed = await firstValueFrom(this.dialog.open(ConfirmDialog, { data }).afterClosed());
    if (!confirmed) {
      return;
    }
    this.actionError.set(null);
    this.disconnecting.set(true);
    try {
      await this.store.disconnect();
    } catch (error) {
      this.actionError.set(AppError.from(error));
    } finally {
      this.disconnecting.set(false);
    }
  }
}
