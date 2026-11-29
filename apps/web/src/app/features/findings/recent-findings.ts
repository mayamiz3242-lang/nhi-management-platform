import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ErrorBanner } from '../../shared/ui/error-banner';
import { RelativeTimePipe } from '../../shared/ui/relative-time.pipe';
import { SeverityBadge } from '../../shared/ui/severity-badge';
import { StatusPill } from '../../shared/ui/status-pill';
import { RecentFindingsStore } from './recent-findings.store';
import { Clock } from '../../shared/clock';

@Component({
  selector: 'ih-recent-findings',
  imports: [
    DatePipe,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    ErrorBanner,
    RelativeTimePipe,
    SeverityBadge,
    StatusPill,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './recent-findings.html',
  styleUrl: './recent-findings.scss',
})
export class RecentFindings {
  protected readonly store = inject(RecentFindingsStore);
  protected readonly clock = inject(Clock);
  readonly projectName = input<string>();
  protected readonly skeletonRows = Array.from({ length: 5 });

  protected toggleOrder(): void {
    void this.store.setOrder(this.store.order() === 'desc' ? 'asc' : 'desc');
  }
}
