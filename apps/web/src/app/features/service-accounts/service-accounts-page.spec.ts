import { signal } from '@angular/core';
import type { FormControl } from '@angular/forms';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import type { ServiceAccount } from '@identityhub/shared';
import { of } from 'rxjs';
import { AppError } from '../../core/app-error';
import { KeyDialog } from './key-dialog';
import { ServiceAccountsPage } from './service-accounts-page';
import { ServiceAccountsStore } from './service-accounts.store';

describe('ServiceAccountsPage', () => {
  let store: Record<string, unknown>;
  let open: ReturnType<typeof vi.fn>;

  function render() {
    open = vi.fn().mockReturnValue({ afterClosed: () => of(true) });
    TestBed.configureTestingModule({
      imports: [ServiceAccountsPage],
      providers: [
        { provide: ServiceAccountsStore, useValue: store },
        { provide: MatDialog, useValue: { open } },
      ],
    });
    const fixture = TestBed.createComponent(ServiceAccountsPage);
    fixture.detectChanges();
    return fixture.componentInstance as unknown as {
      form: { controls: { name: FormControl<string> } };
      create: () => Promise<void>;
      addKey: (account: ServiceAccount, days: number) => Promise<void>;
      accountErrors: () => Record<string, AppError>;
    };
  }

  beforeEach(() => {
    store = {
      load: vi.fn(),
      status: signal('empty'),
      accounts: signal([]),
      error: signal(null),
      create: vi.fn(),
      addKey: vi.fn(),
    };
  });

  it('shows the new key in a dialog that cannot be dismissed by accident', async () => {
    (store['create'] as ReturnType<typeof vi.fn>).mockResolvedValue({
      serviceAccountId: 'sa-1',
      key: { id: 'k', prefix: 'ihk_abcd1234', createdAt: '', expiresAt: '' },
      plaintextKey: 'ihk_x',
    });
    const page = render();
    page.form.controls.name.setValue('ci-pipeline');
    await page.create();

    expect(open).toHaveBeenCalledWith(KeyDialog, expect.objectContaining({ disableClose: true }));
  });

  it('puts name-taken on the name field, with the reason', async () => {
    (store['create'] as ReturnType<typeof vi.fn>).mockRejectedValue(
      new AppError(
        409,
        'name-taken',
        'You revoked a service account with this name earlier',
        "Names can't be reused, so the audit trail stays clear. Pick another name.",
      ),
    );
    const page = render();
    page.form.controls.name.setValue('ci');
    await page.create();

    expect(page.form.controls.name.getError('server')).toBe(
      "You revoked a service account with this name earlier. Names can't be reused, so the audit trail stays clear. Pick another name.",
    );
  });

  it('shows key-limit-reached on the account it belongs to', async () => {
    (store['addKey'] as ReturnType<typeof vi.fn>).mockRejectedValue(
      new AppError(409, 'key-limit-reached', 'This service account already has 2 active keys'),
    );
    const page = render();
    const account = { id: 'sa-1', name: 'ci', scopes: [], createdAt: '', keys: [] };
    await page.addKey(account, 90);

    expect(page.accountErrors()['sa-1']?.type).toBe('key-limit-reached');
  });
});
