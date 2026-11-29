import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import type { FieldError } from '@identityhub/shared';
import type { AppError } from '../../core/app-error';

@Component({
  selector: 'ih-error-banner',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as error) {
      <div class="banner" role="alert">
        <mat-icon aria-hidden="true" svgIcon="error" />
        <div class="text">
          <strong>{{ error.title }}</strong>
          @if (error.detail) {
            <span>{{ error.detail }}</span>
          }
          @if (reasons().length) {
            <ul>
              @for (reason of reasons(); track $index) {
                <li>{{ reason.message }}</li>
              }
            </ul>
          }
        </div>
        @if (retryable()) {
          <button mat-button type="button" (click)="retry.emit()">Retry</button>
        }
      </div>
    }
  `,
  styles: `
    .banner {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 12px 16px;
      border-radius: var(--ih-radius);
      background: var(--ih-danger-bg);
      color: var(--ih-danger);
      margin-bottom: 16px;
    }
    .text {
      display: flex;
      flex-direction: column;
      gap: 2px;
      flex: 1;
    }
    ul {
      margin: 4px 0 0;
      padding-left: 18px;
    }
  `,
})
export class ErrorBanner {
  readonly error = input<AppError | null>(null);
  // Field errors that have no form field to sit on, e.g. Jira's own field ids.
  readonly reasons = input<FieldError[]>([]);
  readonly retryable = input(false);
  readonly retry = output<void>();
}
