import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { LIMITS } from '@identityhub/shared';
import { AppError } from '../../core/app-error';
import { safeReturnUrl } from '../../core/auth.guards';
import { AuthStore } from '../../core/auth.store';
import { applyServerErrors, fieldError } from '../../shared/forms';
import { ErrorBanner } from '../../shared/ui/error-banner';

@Component({
  selector: 'ih-auth-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ErrorBanner,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './auth-page.html',
  styleUrl: './auth-page.scss',
})
export class AuthPage {
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);

  // Route data and query params, bound by withComponentInputBinding().
  readonly mode = input<'login' | 'signup'>('login');
  readonly returnUrl = input<string>();
  readonly reason = input<string>();

  protected readonly isSignUp = computed(() => this.mode() === 'signup');
  protected readonly submitting = signal(false);
  protected readonly error = signal<AppError | null>(null);
  protected readonly minPassword = LIMITS.passwordMin;

  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(LIMITS.emailMax)]],
    password: ['', [Validators.required, Validators.maxLength(LIMITS.passwordMax)]],
  });

  protected readonly fieldError = fieldError;

  protected async submit(): Promise<void> {
    const password = this.form.controls.password;
    // The minimum only applies to new passwords; login never hints at the policy (decision S1b).
    password.setValidators([
      Validators.required,
      Validators.maxLength(LIMITS.passwordMax),
      ...(this.isSignUp() ? [Validators.minLength(LIMITS.passwordMin)] : []),
    ]);
    password.updateValueAndValidity();
    this.form.markAllAsTouched();
    if (this.form.invalid || this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.error.set(null);
    try {
      const credentials = this.form.getRawValue();
      await (this.isSignUp() ? this.auth.signUp(credentials) : this.auth.login(credentials));
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()));
    } catch (error) {
      const appError = AppError.from(error);
      applyServerErrors(this.form, appError);
      this.error.set(appError);
    } finally {
      this.submitting.set(false);
    }
  }
}
