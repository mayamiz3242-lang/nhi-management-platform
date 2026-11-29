import { FormControl, FormGroup, Validators } from '@angular/forms';
import { AppError } from '../core/app-error';
import { applyServerErrors, fieldError } from './forms';

describe('applyServerErrors', () => {
  it('puts field errors on matching controls and returns the rest for a banner', () => {
    const form = new FormGroup({ title: new FormControl(''), projectKey: new FormControl('') });
    const error = new AppError(422, 'jira-required-fields', 'Project requires fields', undefined, [
      { field: 'title', message: 'Title must be a single line' },
      { field: 'customfield_10010', message: 'Team is required.' },
      { field: 'jira', message: 'Something else.' },
    ]);

    const unmatched = applyServerErrors(form, error);

    expect(fieldError(form.controls.title, 'Title')).toBe('Title must be a single line');
    expect(unmatched.map((e) => e.field)).toEqual(['customfield_10010', 'jira']);
  });
});

describe('fieldError', () => {
  it('stays quiet until the field was touched, then explains the first problem', () => {
    const control = new FormControl('', [Validators.required, Validators.minLength(12)]);
    expect(fieldError(control, 'Password')).toBeNull();
    control.markAsTouched();
    expect(fieldError(control, 'Password')).toBe('Password is required');
    control.setValue('short');
    expect(fieldError(control, 'Password')).toBe('Password must be at least 12 characters');
  });
});
