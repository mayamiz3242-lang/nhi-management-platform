import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { FormGroupDirective } from '@angular/forms';
import { ApiClient } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { FindingForm, createFindingForm, toRequest } from './finding-form';

function filled() {
  const form = createFindingForm();
  form.setValue({
    title: '  Stale service account: svc-deploy-prod  ',
    severity: 'high',
    identityType: 'service_account',
    identityIdentifier: ' svc-deploy-prod ',
    findingType: 'stale',
    platform: null,
    environment: null,
    description: '',
  });
  return form;
}

describe('createFindingForm', () => {
  it('rejects a title with a line break (U2a) and one over 255 characters', () => {
    const form = filled();
    form.controls.title.setValue('First line\nsecond line');
    expect(form.controls.title.hasError('pattern')).toBe(true);
    form.controls.title.setValue('x'.repeat(256));
    expect(form.controls.title.hasError('maxlength')).toBe(true);
  });

  it('builds the request with trimmed text and without empty optional fields', () => {
    expect(toRequest(filled(), 'KAN')).toEqual({
      projectKey: 'KAN',
      title: 'Stale service account: svc-deploy-prod',
      severity: 'high',
      identityType: 'service_account',
      identityIdentifier: 'svc-deploy-prod',
      findingType: 'stale',
    });
  });
});

describe('FindingForm', () => {
  let createFinding: ReturnType<typeof vi.fn>;

  function render() {
    TestBed.configureTestingModule({
      imports: [FindingForm],
      providers: [{ provide: ApiClient, useValue: { createFinding: (createFinding = vi.fn()) } }],
    });
    const fixture = TestBed.createComponent(FindingForm);
    fixture.componentRef.setInput('project', { key: 'KAN', name: 'My Software Team' });
    fixture.detectChanges();
    const component = fixture.componentInstance as unknown as {
      form: ReturnType<typeof createFindingForm>;
      submit: () => Promise<void>;
      error: () => AppError | null;
    };
    component.form.setValue(filled().getRawValue());
    return { fixture, component };
  }

  it('clears the form, including its submitted state, and uses a new key for the next finding', async () => {
    const { fixture, component } = render();
    const created = vi.fn();
    fixture.componentInstance.created.subscribe(created);
    createFinding.mockResolvedValue({
      issueKey: 'KAN-7',
      issueUrl: 'u',
      projectKey: 'KAN',
      replayed: false,
      redactedSecrets: 0,
    });

    const directive = fixture.debugElement
      .query(By.directive(FormGroupDirective))
      .injector.get(FormGroupDirective);
    directive.onSubmit(new Event('submit'));
    await fixture.whenStable();

    const [, firstKey] = createFinding.mock.calls[0] as [unknown, string];
    expect(firstKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(created).toHaveBeenCalledWith(expect.objectContaining({ issueKey: 'KAN-7' }));
    expect(directive.submitted).toBe(false);
    expect(component.form.controls.title.value).toBe('');

    component.form.setValue(filled().getRawValue());
    await component.submit();
    expect((createFinding.mock.calls[1] as [unknown, string])[1]).not.toBe(firstKey);
  });

  it('reuses the Idempotency-Key when the same finding is resubmitted after a failure (A4d)', async () => {
    const { component } = render();
    createFinding.mockRejectedValueOnce(new AppError(0, 'network', "Can't reach IdentityHub"));
    await component.submit();
    createFinding.mockResolvedValueOnce({
      issueKey: 'KAN-7',
      issueUrl: 'u',
      projectKey: 'KAN',
      replayed: true,
      redactedSecrets: 0,
    });
    await component.submit();

    const keys = createFinding.mock.calls.map((call) => (call as [unknown, string])[1]);
    expect(keys[1]).toBe(keys[0]);
  });

  it('uses a new key once the finding was edited (A4d)', async () => {
    const { component } = render();
    createFinding.mockRejectedValue(new AppError(0, 'network', "Can't reach IdentityHub"));
    await component.submit();
    component.form.controls.severity.setValue('critical');
    await component.submit();

    const keys = createFinding.mock.calls.map((call) => (call as [unknown, string])[1]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('puts field errors on fields, and project problems next to the project picker', async () => {
    const { fixture, component } = render();
    const projectError = vi.fn();
    fixture.componentInstance.projectError.subscribe(projectError);

    createFinding.mockRejectedValue(
      new AppError(400, 'validation-failed', 'Some fields are invalid', undefined, [
        { field: 'title', message: 'Title must be a single line' },
      ]),
    );
    await component.submit();
    expect(component.form.controls.title.getError('server')).toBe('Title must be a single line');

    // As a user would: editing the title clears its server error before the next submit.
    component.form.controls.title.setValue('Stale service account: svc-deploy-prod');
    createFinding.mockRejectedValue(
      new AppError(422, 'jira-labels-not-allowed', "Project KAN doesn't accept labels"),
    );
    await component.submit();
    expect(projectError).toHaveBeenLastCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({ type: 'jira-labels-not-allowed' }),
      }),
    );
    expect(component.error()).toBeNull();
  });
});
