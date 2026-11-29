import type { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.guards';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/auth-page').then((m) => m.AuthPage),
    data: { mode: 'login' },
    title: 'Log in · IdentityHub',
  },
  {
    path: 'signup',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/auth-page').then((m) => m.AuthPage),
    data: { mode: 'signup' },
    title: 'Sign up · IdentityHub',
  },
  {
    path: '',
    canActivate: [authGuard],
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/findings/findings-page').then((m) => m.FindingsPage),
        title: 'Findings · IdentityHub',
      },
      {
        path: 'settings/jira',
        loadComponent: () =>
          import('./features/jira/jira-settings-page').then((m) => m.JiraSettingsPage),
        title: 'Jira connection · IdentityHub',
      },
      {
        path: 'settings/service-accounts',
        loadComponent: () =>
          import('./features/service-accounts/service-accounts-page').then(
            (m) => m.ServiceAccountsPage,
          ),
        title: 'Service accounts · IdentityHub',
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
