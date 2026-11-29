import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { FindingTicket } from '@identityhub/shared';

@Component({
  selector: 'ih-status-pill',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="pill" [class]="category()">{{ status() }}</span>`,
  styles: `
    .pill {
      display: inline-block;
      padding: 2px 12px;
      border-radius: 999px;
      border: 1px solid var(--ih-border);
      font: var(--mat-sys-label-medium);
      white-space: nowrap;
    }
    .indeterminate {
      background: var(--ih-info-bg);
      border-color: var(--ih-info-border);
    }
    .done {
      background: var(--ih-success-bg);
      border-color: var(--ih-success-border);
    }
  `,
})
export class StatusPill {
  readonly status = input.required<string>();
  readonly category = input<FindingTicket['statusCategory']>('unknown');
}
