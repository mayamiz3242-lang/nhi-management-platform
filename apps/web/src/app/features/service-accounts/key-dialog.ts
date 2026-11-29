import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import type { CreatedApiKey } from '@identityhub/shared';

export interface KeyDialogData {
  created: CreatedApiKey;
  accountName: string;
}

@Component({
  selector: 'ih-key-dialog',
  imports: [DatePipe, MatDialogModule, MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>API key for {{ data.accountName }}</h2>
    <mat-dialog-content>
      <p class="warning" role="alert">
        <mat-icon svgIcon="warning" aria-hidden="true" />
        Copy this key now. You won't see it again: IdentityHub stores only a hash of it.
      </p>
      <div class="key-row">
        <input
          #keyField
          class="key"
          readonly
          [value]="data.created.plaintextKey"
          aria-label="API key"
          (focus)="keyField.select()"
        />
        <button mat-stroked-button type="button" (click)="copy(keyField)">
          <mat-icon svgIcon="content_copy" aria-hidden="true" />
          {{ copied() ? 'Copied' : 'Copy' }}
        </button>
      </div>
      @if (copyFailed()) {
        <p class="ih-muted" role="status">
          Copying isn't allowed here. The key is selected: press Ctrl+C (⌘C on Mac).
        </p>
      }
      <p class="ih-muted">
        Expires {{ data.created.key.expiresAt | date: 'mediumDate' }}. Send it as
        <code>Authorization: Bearer &lt;key&gt;</code> to <code>POST /api/v1/findings</code>; see
        the <a href="/api/docs" target="_blank" rel="noopener noreferrer">API docs</a>.
      </p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button type="button" mat-dialog-close>I've stored the key</button>
    </mat-dialog-actions>
  `,
  styles: `
    .warning {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      padding: 12px;
      border-radius: var(--ih-radius);
      background: var(--ih-warning-bg);
      color: var(--ih-warning);
    }
    .key-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .key {
      flex: 1;
      min-width: 0;
      padding: 10px 12px;
      border: 1px solid var(--ih-border);
      border-radius: var(--ih-radius);
      font:
        13px/1.4 ui-monospace,
        SFMono-Regular,
        Menlo,
        monospace;
      background: var(--ih-bg);
    }
  `,
})
export class KeyDialog {
  readonly data = inject<KeyDialogData>(MAT_DIALOG_DATA);
  protected readonly copied = signal(false);
  protected readonly copyFailed = signal(false);

  protected async copy(field: HTMLInputElement): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.data.created.plaintextKey);
      this.copied.set(true);
    } catch {
      field.select();
      this.copyFailed.set(true);
    }
  }
}
