import { TestBed } from '@angular/core/testing';
import {
  Router,
  UrlTree,
  provideRouter,
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
} from '@angular/router';
import { authGuard, guestGuard, safeReturnUrl } from './auth.guards';
import { AuthStore } from './auth.store';

describe('auth guards', () => {
  let status: 'unknown' | 'authenticated' | 'anonymous';
  const run = (guard: typeof authGuard, url = '/settings/jira') =>
    TestBed.runInInjectionContext(() =>
      guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
    );

  beforeEach(() => {
    status = 'anonymous';
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthStore, useValue: { status: () => status } }],
    });
  });

  it('sends anonymous users to the login page and remembers where they were going', () => {
    const result = run(authGuard) as UrlTree;
    expect(TestBed.inject(Router).serializeUrl(result)).toBe('/login?returnUrl=%2Fsettings%2Fjira');
  });

  it('lets signed-in users through, and keeps them away from login and sign-up', () => {
    status = 'authenticated';
    expect(run(authGuard)).toBe(true);
    expect(TestBed.inject(Router).serializeUrl(run(guestGuard) as UrlTree)).toBe('/');
  });
});

describe('safeReturnUrl', () => {
  it.each([
    ['/settings/jira', '/settings/jira'],
    ['/?x=1', '/?x=1'],
    [undefined, '/'],
    ['', '/'],
    ['https://evil.example', '/'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['javascript:alert(1)', '/'],
  ])('%j → %j', (input, expected) => {
    expect(safeReturnUrl(input)).toBe(expected);
  });
});
