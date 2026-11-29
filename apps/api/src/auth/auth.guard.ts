import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Problems } from '../common/problem.exception.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { ApiKeyAuthenticator } from '../service-accounts/api-key-authenticator.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { API_KEY_SCOPE, IS_PUBLIC } from './public.decorator.js';
import { CSRF_HEADER, SESSION_COOKIE, SessionService } from './session.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly apiKeys: ApiKeyAuthenticator,
    private readonly crypto: CryptoService,
    private readonly tenant: TenantContext,
  ) {}

  /**
   * Every route needs authentication unless marked @Public().
   * - `Authorization: Bearer ihk_…` → service account. A bad key is a 401; a valid key on a route
   *   without @AllowApiKey(scope), or without that scope, is a 403 (decision S4c). No CSRF check:
   *   browsers never send the Authorization header on their own.
   * - Otherwise the session cookie → user; state-changing requests must also send the
   *   CSRF token (decision S1).
   * The principal is stored in TenantContext for the rest of the request.
   */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();

    const authorization = request.headers.authorization;
    if (authorization) {
      const scope = this.reflector.getAllAndOverride<string | undefined>(API_KEY_SCOPE, targets);
      return this.authenticateApiKey(authorization, scope);
    }
    return this.authenticateSession(request);
  }

  private async authenticateApiKey(
    authorization: string,
    scope: string | undefined,
  ): Promise<boolean> {
    // The scheme name is case-insensitive (RFC 7235).
    const key = /^bearer\s+(\S+)$/i.exec(authorization.trim())?.[1];
    const principal = key ? await this.apiKeys.authenticate(key) : null;
    if (!principal) {
      throw Problems.invalidApiKey();
    }
    if (!scope) {
      throw Problems.forbidden('This endpoint is only available to signed-in users, not API keys.');
    }
    if (!principal.scopes.includes(scope)) {
      throw Problems.forbidden(`This API key lacks the "${scope}" scope.`);
    }
    this.tenant.set(principal);
    return true;
  }

  private async authenticateSession(request: Request): Promise<boolean> {
    const token = (request.cookies as Record<string, string | undefined>)[SESSION_COOKIE];
    const session = token ? await this.sessions.resolve(token) : null;
    if (!session) {
      throw Problems.unauthenticated();
    }
    if (!SAFE_METHODS.has(request.method)) {
      const header = request.headers[CSRF_HEADER];
      if (typeof header !== 'string' || !this.crypto.safeEqual(header, session.csrfToken)) {
        throw Problems.csrf();
      }
    }
    this.tenant.set({
      kind: 'user',
      tenantId: session.user.id, // user = tenant (decision T1)
      userId: session.user.id,
      email: session.user.email,
      sessionId: session.id,
    });
    return true;
  }
}
