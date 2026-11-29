import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import type { AppConfig } from '../config/app-config.js';
import { ProblemException } from '../common/problem.exception.js';
import { CryptoService } from '../crypto/crypto.service.js';
import type { ApiKeyAuthenticator } from '../service-accounts/api-key-authenticator.js';
import type { Principal, ServiceAccountPrincipal } from '../tenancy/principal.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { AuthGuard } from './auth.guard.js';
import { AllowApiKey, Public } from './public.decorator.js';
import type { ActiveSession, SessionService } from './session.service.js';

class Routes {
  @Public() login() {}
  sessionOnly() {}
  @AllowApiKey('findings:create') createFinding() {}
}

const SESSION: ActiveSession = {
  id: 'session-hash',
  csrfToken: 'csrf-123',
  user: { id: 'user-1', email: 'alice@identityhub.test' },
};
const KEY_PRINCIPAL: ServiceAccountPrincipal = {
  kind: 'service_account',
  tenantId: 'user-1',
  serviceAccountId: 'sa-1',
  serviceAccountName: 'ci-pipeline',
  apiKeyId: 'key-1',
  scopes: ['findings:create'],
};

function context(
  route: keyof Routes,
  request: { method?: string; headers?: Record<string, string>; cookies?: Record<string, string> },
): ExecutionContext {
  const req = { method: 'GET', headers: {}, cookies: {}, ...request };
  return {
    getHandler: () => Routes.prototype[route],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

async function problemType(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemException) return `${error.problem.status} ${error.problem.type}`;
    throw error;
  }
  return 'allowed';
}

describe('AuthGuard', () => {
  let principal: Principal | undefined;
  let keyResult: ServiceAccountPrincipal | null;
  let guard: AuthGuard;

  beforeEach(() => {
    principal = undefined;
    keyResult = KEY_PRINCIPAL;
    const sessions = {
      resolve: async (token: string) => (token === 'good' ? SESSION : null),
    } as SessionService;
    const apiKeys = { authenticate: async () => keyResult } as unknown as ApiKeyAuthenticator;
    const tenant = { set: (p: Principal) => (principal = p) } as TenantContext;
    const crypto = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);
    guard = new AuthGuard(new Reflector(), sessions, apiKeys, crypto, tenant);
  });

  it('lets public routes through without credentials', async () => {
    expect(await problemType(guard.canActivate(context('login', {})))).toBe('allowed');
  });

  describe('browser sessions', () => {
    it('rejects a request without a session cookie', async () => {
      expect(await problemType(guard.canActivate(context('sessionOnly', {})))).toBe(
        '401 unauthenticated',
      );
    });

    it('rejects an unknown or expired session', async () => {
      const ctx = context('sessionOnly', { cookies: { ih_session: 'expired' } });
      expect(await problemType(guard.canActivate(ctx))).toBe('401 unauthenticated');
    });

    it('accepts a valid session on a GET and sets the user principal (tenant = user)', async () => {
      const ctx = context('sessionOnly', { cookies: { ih_session: 'good' } });
      expect(await problemType(guard.canActivate(ctx))).toBe('allowed');
      expect(principal).toMatchObject({ kind: 'user', tenantId: 'user-1', userId: 'user-1' });
    });

    it('rejects a state-changing request without the CSRF header', async () => {
      const ctx = context('sessionOnly', { method: 'POST', cookies: { ih_session: 'good' } });
      expect(await problemType(guard.canActivate(ctx))).toBe('403 csrf-check-failed');
      expect(principal).toBeUndefined();
    });

    it('rejects a state-changing request with a wrong CSRF token', async () => {
      const ctx = context('sessionOnly', {
        method: 'DELETE',
        cookies: { ih_session: 'good' },
        headers: { 'x-xsrf-token': 'csrf-999' },
      });
      expect(await problemType(guard.canActivate(ctx))).toBe('403 csrf-check-failed');
    });

    it('accepts a state-changing request with the matching CSRF token', async () => {
      const ctx = context('sessionOnly', {
        method: 'POST',
        cookies: { ih_session: 'good' },
        headers: { 'x-xsrf-token': 'csrf-123' },
      });
      expect(await problemType(guard.canActivate(ctx))).toBe('allowed');
    });
  });

  describe('API keys', () => {
    const withKey = (route: keyof Routes, authorization = 'Bearer ihk_valid') =>
      context(route, { method: 'POST', headers: { authorization } });

    it('accepts a valid key with the right scope, without CSRF', async () => {
      expect(await problemType(guard.canActivate(withKey('createFinding')))).toBe('allowed');
      expect(principal).toEqual(KEY_PRINCIPAL);
    });

    it('accepts the Bearer scheme in any letter case', async () => {
      const ctx = withKey('createFinding', 'bearer ihk_valid');
      expect(await problemType(guard.canActivate(ctx))).toBe('allowed');
    });

    it('refuses a valid key on a route that does not opt in to keys', async () => {
      expect(await problemType(guard.canActivate(withKey('sessionOnly')))).toBe('403 forbidden');
    });

    it('rejects a bad key with 401 even on a session-only route', async () => {
      keyResult = null;
      expect(await problemType(guard.canActivate(withKey('sessionOnly')))).toBe(
        '401 invalid-api-key',
      );
    });

    it('does not fall back to a valid session cookie when the key is bad', async () => {
      keyResult = null;
      const ctx = context('createFinding', {
        method: 'POST',
        headers: { authorization: 'Bearer ihk_bad', 'x-xsrf-token': 'csrf-123' },
        cookies: { ih_session: 'good' },
      });
      expect(await problemType(guard.canActivate(ctx))).toBe('401 invalid-api-key');
      expect(principal).toBeUndefined();
    });

    it('rejects the request when the authenticator does not recognise the key', async () => {
      keyResult = null;
      expect(await problemType(guard.canActivate(withKey('createFinding')))).toBe(
        '401 invalid-api-key',
      );
    });

    it('rejects a non-Bearer authorization header', async () => {
      expect(await problemType(guard.canActivate(withKey('createFinding', 'Basic abc')))).toBe(
        '401 invalid-api-key',
      );
    });

    it('rejects a key without the required scope', async () => {
      keyResult = { ...KEY_PRINCIPAL, scopes: [] };
      expect(await problemType(guard.canActivate(withKey('createFinding')))).toBe('403 forbidden');
    });
  });
});
