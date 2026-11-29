import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AppError } from './app-error';
import { JiraConnectionStore } from '../features/jira/jira-connection.store';
import { AuthStore } from './auth.store';

// A 401 from these means "wrong credentials" or "not signed in yet", not "your session ended".
const AUTH_CALLS = ['/api/v1/auth/login', '/api/v1/auth/signup', '/api/v1/auth/me'];

/**
 * Turns every failed call into an AppError (Problem Details or network), sends the user to the
 * login page when the session has ended, and raises the app-wide "Reconnect Jira" banner on 424.
 */
export const errorInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthStore);
  const jira = inject(JiraConnectionStore);
  const router = inject(Router);

  return next(request).pipe(
    catchError((error: unknown) => {
      const appError = AppError.from(error);
      if (appError.status === 401 && !AUTH_CALLS.includes(request.url)) {
        auth.sessionEnded();
        void router.navigate(['/login'], {
          queryParams: { returnUrl: router.url, reason: 'session-ended' },
        });
      }
      if (appError.type === 'jira-auth-failed') {
        jira.needsReconnect.set(true);
      }
      return throwError(() => appError);
    }),
  );
};
