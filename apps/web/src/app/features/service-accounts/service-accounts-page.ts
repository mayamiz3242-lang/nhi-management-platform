import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
  viewChild,
  type OnInit,
} from '@angular/core';
import {
  FormGroupDirective,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import {
  LIMITS,
  SERVICE_ACCOUNT_NAME_PATTERN,
  type CreatedApiKey,
  type ServiceAccount,
} from '@identityhub/shared';
import { firstValueFrom } from 'rxjs';
import { AppError } from '../../core/app-error';
import { Clock } from '../../shared/clock';
import { applyServerErrors, fieldError } from '../../shared/forms';
import { ConfirmDialog, type ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { ErrorBanner } from '../../shared/ui/error-banner';
import { RelativeTimePipe } from '../../shared/ui/relative-time.pipe';
import { KeyDialog, type KeyDialogData } from './key-dialog';
import { DEFAULT_EXPIRY_DAYS, EXPIRY_PRESETS_DAYS, activeKeyCount, keyStatus } from './key-status';
import { ServiceAccountsStore } from './service-accounts.store';

@Component({
  selector: 'ih-service-accounts-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatSelectModule,
    ErrorBanner,
    RelativeTimePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './service-accounts-page.html',
  styleUrl: './service-accounts-page.scss',
})
export class ServiceAccountsPage implements OnInit {
  protected readonly store = inject(ServiceAccountsStore);
  protected readonly clock = inject(Clock);
  private readonly dialog = inject(MatDialog);

  protected readonly presets = EXPIRY_PRESETS_DAYS;
  protected readonly maxActiveKeys = LIMITS.activeKeysPerAccount;
  protected readonly keyStatus = keyStatus;
  protected readonly activeKeyCount = activeKeyCount;
  protected readonly fieldError = fieldError;

  protected readonly creating = signal(false);
  protected readonly createError = signal<AppError | null>(null);
  // Errors of the add-key / revoke actions, shown on the account they belong to (U14).
  protected readonly accountErrors = signal<Record<string, AppError>>({});
  // Accounts with an action in flight; each account's buttons stay disabled until its own action ends.
  private readonly busy = signal<ReadonlySet<string>>(new Set());

  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [
      '',
      [
        Validators.required,
        Validators.maxLength(LIMITS.serviceAccountNameMax),
        Validators.pattern(SERVICE_ACCOUNT_NAME_PATTERN),
      ],
    ],
    expiresInDays: [DEFAULT_EXPIRY_DAYS as number],
  });
  private readonly formDirective = viewChild.required(FormGroupDirective);

  ngOnInit(): void {
    void this.store.load();
  }

  protected nameError(): string | null {
    const control = this.form.controls.name;
    if (control.touched && control.hasError('pattern')) {
      return 'Start with a letter or digit; then use letters, digits, spaces, dots, dashes or underscores';
    }
    return fieldError(control, 'Name');
  }

  protected async create(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.creating()) {
      return;
    }
    this.creating.set(true);
    this.createError.set(null);
    const { name, expiresInDays } = this.form.getRawValue();
    try {
      const created = await this.store.create(name.trim(), expiresInDays);
      this.formDirective().resetForm({ name: '', expiresInDays: DEFAULT_EXPIRY_DAYS });
      this.showKey(created, name.trim());
    } catch (error) {
      const appError = AppError.from(error);
      if (appError.type === 'name-taken') {
        const message = appError.detail ? `${appError.title}. ${appError.detail}` : appError.title;
        this.form.controls.name.setErrors({ server: message });
      } else {
        applyServerErrors(this.form, appError);
        this.createError.set(appError);
      }
    } finally {
      this.creating.set(false);
    }
  }

  protected addKey(account: ServiceAccount, expiresInDays: number): Promise<void> {
    return this.run(account.id, async () => {
      this.showKey(await this.store.addKey(account.id, expiresInDays), account.name);
    });
  }

  protected async revokeKey(account: ServiceAccount, keyId: string, prefix: string): Promise<void> {
    const confirmed = await this.confirm({
      title: `Revoke key ${prefix}…?`,
      message: `Pipelines using this key get "Invalid API key" from now on. ${account.name} keeps its other keys.`,
      confirm: 'Revoke key',
    });
    if (confirmed) {
      await this.run(account.id, () => this.store.revokeKey(account.id, keyId));
    }
  }

  protected async revoke(account: ServiceAccount): Promise<void> {
    const confirmed = await this.confirm({
      title: `Revoke ${account.name}?`,
      message:
        'All its keys stop working immediately. Its name can’t be reused afterwards, so the audit trail stays clear.',
      confirm: 'Revoke service account',
    });
    if (confirmed) {
      await this.run(account.id, () => this.store.revoke(account.id));
    }
  }

  protected isBusy(accountId: string): boolean {
    return this.busy().has(accountId);
  }

  private async run(accountId: string, action: () => Promise<void>): Promise<void> {
    this.busy.update((ids) => new Set(ids).add(accountId));
    this.accountErrors.update(({ [accountId]: _dropped, ...rest }) => rest);
    try {
      await action();
    } catch (error) {
      this.accountErrors.update((errors) => ({ ...errors, [accountId]: AppError.from(error) }));
    } finally {
      this.busy.update((ids) => {
        const next = new Set(ids);
        next.delete(accountId);
        return next;
      });
    }
  }

  private showKey(created: CreatedApiKey, accountName: string): void {
    const data: KeyDialogData = { created, accountName };
    // No Escape or backdrop close: the key is shown once, so closing must be a deliberate choice.
    this.dialog.open(KeyDialog, { data, disableClose: true, width: '560px' });
  }

  private confirm(data: ConfirmDialogData): Promise<boolean> {
    return firstValueFrom(this.dialog.open(ConfirmDialog, { data }).afterClosed()).then(Boolean);
  }
}
