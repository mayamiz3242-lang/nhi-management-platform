import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthStore } from './core/auth.store';
import { JiraConnectionStore } from './features/jira/jira-connection.store';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly auth = inject(AuthStore);
  protected readonly jira = inject(JiraConnectionStore);
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);

  /** User-scoped stores reset themselves when the user changes (decision T1a). */
  protected async logout(): Promise<void> {
    const confirmed = await this.auth.logout();
    await this.router.navigate(['/login']);
    if (!confirmed) {
      this.snackBar.open(
        "Signed out here. We couldn't reach the server, so your session may stay active until it expires.",
        'OK',
        { duration: 10_000 },
      );
    }
  }
}
