import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { AuthStore } from './auth.store';

export const authGuard: CanActivateFn = (_route, state) =>
  inject(AuthStore).status() === 'authenticated'
    ? true
    : inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });

export const guestGuard: CanActivateFn = () =>
  inject(AuthStore).status() === 'authenticated' ? inject(Router).createUrlTree(['/']) : true;

/** Only same-app paths, so a crafted `returnUrl` can't send the user to another site after login. */
export function safeReturnUrl(value: string | null | undefined): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
    ? value
    : '/';
}
