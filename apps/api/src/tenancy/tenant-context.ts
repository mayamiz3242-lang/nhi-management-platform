import { Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import type { Principal, UserPrincipal } from './principal.js';

const PRINCIPAL_KEY = 'principal';

@Injectable()
export class TenantContext {
  constructor(private readonly cls: ClsService) {}

  set(principal: Principal): void {
    this.cls.set(PRINCIPAL_KEY, principal);
  }

  principal(): Principal {
    const principal = this.cls.get<Principal | undefined>(PRINCIPAL_KEY);
    if (!principal) {
      // A bug, not a user error: tenant-scoped code ran without an authenticated principal.
      throw new Error('No principal in TenantContext');
    }
    return principal;
  }

  tenantId(): string {
    return this.principal().tenantId;
  }

  user(): UserPrincipal {
    const principal = this.principal();
    if (principal.kind !== 'user') {
      throw new Error('Expected a user principal');
    }
    return principal;
  }
}
