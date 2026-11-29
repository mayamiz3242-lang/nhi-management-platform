import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { ApiClient } from './core/api-client';
import { AuthStore } from './core/auth.store';

describe('App logout (S1e)', () => {
  it('always ends on /login with no user, and explains when the server could not be reached', async () => {
    const api = {
      login: vi.fn().mockResolvedValue({ id: 'u1', email: 'alice@identityhub.test' }),
      logout: vi.fn().mockRejectedValue(new Error('offline')),
    };
    const snackBar = { open: vi.fn() };
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        { provide: ApiClient, useValue: api },
        { provide: MatSnackBar, useValue: snackBar },
      ],
    });
    const auth = TestBed.inject(AuthStore);
    await auth.login({ email: 'alice@identityhub.test', password: 'x' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(App);
    await (fixture.componentInstance as unknown as { logout: () => Promise<void> }).logout();

    expect(navigate).toHaveBeenCalledWith(['/login']);
    expect(auth.user()).toBeNull();
    expect(snackBar.open).toHaveBeenCalledWith(
      expect.stringContaining("We couldn't reach the server"),
      'OK',
      expect.any(Object),
    );
  });
});
