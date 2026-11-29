import type { AbstractControl, FormGroup } from '@angular/forms';
import type { FieldError } from '@identityhub/shared';
import type { AppError } from '../core/app-error';

/**
 * Puts each server field error on the form control of the same name and returns the rest,
 * e.g. Jira's own field ids (`customfield_10010`, `jira`), for a banner.
 */
export function applyServerErrors(form: FormGroup, error: AppError): FieldError[] {
  const unmatched: FieldError[] = [];
  for (const fieldError of error.errors) {
    const control = form.get(fieldError.field);
    if (control) {
      control.setErrors({ server: fieldError.message });
      control.markAsTouched();
    } else {
      unmatched.push(fieldError);
    }
  }
  return unmatched;
}

/** The message to show under a field, or null when it is valid or untouched. */
export function fieldError(control: AbstractControl | null, label: string): string | null {
  if (!control || !control.errors || !control.touched) {
    return null;
  }
  const errors = control.errors;
  if (errors['server']) return errors['server'] as string;
  if (errors['required']) return `${label} is required`;
  if (errors['email']) return 'Enter a valid email address';
  if (errors['minlength'])
    return `${label} must be at least ${(errors['minlength'] as { requiredLength: number }).requiredLength} characters`;
  if (errors['maxlength'])
    return `${label} must be at most ${(errors['maxlength'] as { requiredLength: number }).requiredLength} characters`;
  if (errors['message']) return errors['message'] as string;
  return `${label} is invalid`;
}
