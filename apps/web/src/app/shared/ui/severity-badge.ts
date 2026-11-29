import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { SEVERITY_LABELS, type Severity } from '@identityhub/shared';

@Component({
  selector: 'ih-severity-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (severity(); as severity) {
      <span class="badge" [class]="severity">{{ labels[severity] }}</span>
    } @else {
      <span class="ih-muted" title="The severity label was removed in Jira">—</span>
    }
  `,
  styles: `
    .badge {
      display: inline-block;
      min-width: 64px;
      padding: 2px 10px;
      border-radius: 999px;
      border: 1px solid;
      text-align: center;
      font: var(--mat-sys-label-medium);
    }
    .critical {
      color: var(--ih-danger);
      background: var(--ih-danger-bg);
      border-color: var(--ih-danger-border);
    }
    .high {
      color: var(--ih-warning);
      background: var(--ih-warning-bg);
      border-color: var(--ih-warning-border);
    }
    .medium {
      color: var(--ih-neutral);
      background: var(--ih-neutral-bg);
      border-color: var(--ih-neutral-border);
    }
    .low {
      color: var(--ih-success);
      background: var(--ih-success-bg);
      border-color: var(--ih-success-border);
    }
  `,
})
export class SeverityBadge {
  readonly severity = input<Severity | undefined>();
  protected readonly labels = SEVERITY_LABELS;
}
