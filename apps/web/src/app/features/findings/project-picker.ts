import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  type MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { LIMITS, PROJECT_KEY_PATTERN, type JiraProject } from '@identityhub/shared';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  from,
  map,
  of,
  startWith,
  switchMap,
} from 'rxjs';
import { ApiClient } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { ProjectStore } from './project.store';

const SEARCH_LIMIT = 50;

interface SearchResult {
  status: 'loading' | 'ready' | 'error';
  projects: JiraProject[];
  error?: AppError;
}

@Component({
  selector: 'ih-project-picker',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './project-picker.html',
  styleUrl: './project-picker.scss',
})
export class ProjectPicker {
  private readonly api = inject(ApiClient);
  protected readonly projects = inject(ProjectStore);
  readonly changed = output<JiraProject>();

  protected readonly query = new FormControl(
    this.projects.selected() ? display(this.projects.selected()!) : '',
    {
      nonNullable: true,
    },
  );
  protected readonly checking = signal(false);
  protected readonly keyError = signal<string | null>(null);
  protected readonly display = display;

  // Typing a name searches Jira (debounced); only projects the user can create issues in (R5b).
  protected readonly search = toSignal(
    this.query.valueChanges.pipe(
      startWith(''),
      debounceTime(250),
      // Material writes the chosen project object into the field; only typed text is a search.
      map((value: unknown) =>
        typeof value !== 'string' || value === display(this.projects.selected())
          ? ''
          : value.trim(),
      ),
      distinctUntilChanged(),
      switchMap((query) =>
        from(this.api.searchProjects(query.slice(0, LIMITS.projectQueryMax))).pipe(
          map((projects): SearchResult => ({ status: 'ready', projects })),
          catchError((error: unknown) =>
            of<SearchResult>({ status: 'error', projects: [], error: AppError.from(error) }),
          ),
          startWith<SearchResult>({ status: 'loading', projects: [] }),
        ),
      ),
    ),
    { initialValue: { status: 'loading', projects: [] } as SearchResult },
  );
  protected readonly searchLimit = SEARCH_LIMIT;

  constructor() {
    toObservable(this.projects.selected).subscribe((project) => {
      if (project && this.query.value !== display(project)) {
        this.query.setValue(display(project), { emitEvent: false });
      }
    });
  }

  protected choose(event: MatAutocompleteSelectedEvent): void {
    this.pick(event.option.value as JiraProject);
  }

  /** Enter on text that looks like a project key: check it with Jira (R5, R5b). */
  protected async checkTyped(): Promise<void> {
    const raw: unknown = this.query.value;
    const typed = typeof raw === 'string' ? raw.trim() : '';
    if (!typed || typed === display(this.projects.selected())) {
      return;
    }
    const key = typed.toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) {
      return;
    }
    this.checking.set(true);
    this.keyError.set(null);
    const selectedBefore = this.projects.selectedKey();
    // If the user picked a project while Jira was answering, their choice wins.
    const stillRelevant = () => this.projects.selectedKey() === selectedBefore;
    try {
      const project = await this.api.getProject(key);
      if (stillRelevant()) {
        this.pick(project);
      }
    } catch (error) {
      if (stillRelevant()) {
        const appError = AppError.from(error);
        this.keyError.set(
          appError.detail ? `${appError.title}. ${appError.detail}` : appError.title,
        );
      }
    } finally {
      this.checking.set(false);
    }
  }

  /** Leaving the field puts the selected project's name back; it never calls Jira. */
  protected showSelection(): void {
    if (this.checking()) {
      return;
    }
    this.keyError.set(null);
    this.query.setValue(display(this.projects.selected()), { emitEvent: false });
  }

  private pick(project: JiraProject): void {
    this.keyError.set(null);
    this.query.setValue(display(project), { emitEvent: false });
    if (project.key !== this.projects.selectedKey()) {
      this.projects.select(project);
      this.changed.emit(project);
    }
  }
}

function display(value: JiraProject | string | null | undefined): string {
  if (typeof value === 'string') {
    return value;
  }
  return value ? `${value.name} (${value.key})` : '';
}
