import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  FormControl,
  FormGroup,
  FormGroupDirective,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  ENVIRONMENTS,
  ENVIRONMENT_LABELS,
  FINDING_TYPES,
  FINDING_TYPE_LABELS,
  IDENTITY_TYPES,
  IDENTITY_TYPE_LABELS,
  LIMITS,
  PLATFORMS,
  PLATFORM_LABELS,
  SEVERITIES,
  SEVERITY_LABELS,
  SINGLE_LINE_PATTERN,
  type CreatedFinding,
  type CreateFindingRequest,
  type Environment,
  type FieldError,
  type FindingType,
  type IdentityType,
  type JiraProject,
  type Platform,
  type Severity,
} from '@identityhub/shared';
import { ApiClient } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { applyServerErrors, fieldError } from '../../shared/forms';
import { ErrorBanner } from '../../shared/ui/error-banner';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

// Problems with the project itself rather than with the form; the page shows them by the picker.
export const PROJECT_LEVEL_ERRORS = [
  'jira-labels-not-allowed',
  'jira-no-issue-type',
  'jira-project-not-found',
  'jira-forbidden',
];

/** The finding form, with the same limits and patterns the API enforces (decision U2). */
export function createFindingForm() {
  return new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(LIMITS.titleMax),
        Validators.pattern(SINGLE_LINE_PATTERN),
      ],
    }),
    severity: new FormControl<Severity | null>(null, Validators.required),
    identityType: new FormControl<IdentityType | null>(null, Validators.required),
    identityIdentifier: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(LIMITS.identifierMax)],
    }),
    findingType: new FormControl<FindingType | null>(null, Validators.required),
    platform: new FormControl<Platform | null>(null),
    environment: new FormControl<Environment | null>(null),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(LIMITS.descriptionMax)],
    }),
  });
}

export type FindingFormGroup = ReturnType<typeof createFindingForm>;

/** The request body; empty optional fields are left out instead of being sent as null. */
export function toRequest(form: FindingFormGroup, projectKey: string): CreateFindingRequest {
  const value = form.getRawValue();
  return {
    projectKey,
    title: value.title.trim(),
    severity: value.severity!,
    identityType: value.identityType!,
    identityIdentifier: value.identityIdentifier.trim(),
    findingType: value.findingType!,
    ...(value.platform ? { platform: value.platform } : {}),
    ...(value.environment ? { environment: value.environment } : {}),
    ...(value.description.trim() ? { description: value.description } : {}),
  };
}

@Component({
  selector: 'ih-finding-form',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ErrorBanner,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './finding-form.html',
  styleUrl: './finding-form.scss',
})
export class FindingForm {
  private readonly api = inject(ApiClient);

  readonly project = input<JiraProject | null>(null);
  readonly created = output<CreatedFinding>();
  readonly projectError = output<{ error: AppError; reasons: FieldError[] } | null>();

  protected readonly form = createFindingForm();
  private readonly formDirective = viewChild.required(FormGroupDirective);
  protected readonly submitting = signal(false);
  protected readonly error = signal<AppError | null>(null);
  protected readonly reasons = signal<FieldError[]>([]);

  protected readonly options = {
    severities: SEVERITIES.map((value) => ({ value, label: SEVERITY_LABELS[value] })),
    identityTypes: IDENTITY_TYPES.map((value) => ({ value, label: IDENTITY_TYPE_LABELS[value] })),
    findingTypes: FINDING_TYPES.map((value) => ({ value, label: FINDING_TYPE_LABELS[value] })),
    platforms: PLATFORMS.map((value) => ({ value, label: PLATFORM_LABELS[value] })),
    environments: ENVIRONMENTS.map((value) => ({ value, label: ENVIRONMENT_LABELS[value] })),
  };
  protected readonly limits = LIMITS;
  // Reused until the finding is created or changes, so retrying after a lost response replays
  // the first request instead of creating a second ticket (decision A4d).
  private idempotencyKey: string | null = null;

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => (this.idempotencyKey = null));
    effect(() => {
      this.project();
      this.idempotencyKey = null;
    });
  }

  protected message(name: keyof FindingFormGroup['controls'], label: string): string | null {
    const control = this.form.controls[name];
    if (control.hasError('pattern') && control.touched) {
      return 'Title must be a single line';
    }
    return fieldError(control, label);
  }

  protected async submit(): Promise<void> {
    const project = this.project();
    this.form.markAllAsTouched();
    if (!project || this.form.invalid || this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    this.reasons.set([]);
    this.projectError.emit(null);
    try {
      this.idempotencyKey ??= crypto.randomUUID();
      const created = await this.api.createFinding(
        toRequest(this.form, project.key),
        this.idempotencyKey,
      );
      this.idempotencyKey = null;
      // resetForm also clears the submitted flag, so the empty form isn't shown in red.
      this.formDirective().resetForm();
      this.created.emit(created);
    } catch (error) {
      const appError = AppError.from(error);
      const unmatched = applyServerErrors(this.form, appError);
      if (PROJECT_LEVEL_ERRORS.includes(appError.type)) {
        this.projectError.emit({ error: appError, reasons: unmatched });
      } else {
        this.error.set(appError);
        this.reasons.set(unmatched);
      }
    } finally {
      this.submitting.set(false);
    }
  }
}
